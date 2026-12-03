/* -------------------------------------------------------------
   ESP32 – Cloud-Only Fingerprint Enrol / Verify / Delete
   + OLED (U8g2) + Supabase (Templates + Temporary Result Sheet)
   ------------------------------------------------------------- */
#include <HardwareSerial.h>
#include <Adafruit_Fingerprint.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <U8g2lib.h>
#include <HTTPClient.h>

/* -------------------- USER SETTINGS -------------------- */
const char* WIFI_SSID     = "Suhas's M5";
const char* WIFI_PASSWORD = "9901112896";

/* MQTT – HiveMQ public broker (plain TCP for ESP32) */
const char* MQTT_BROKER   = "broker.hivemq.com";
const uint16_t MQTT_PORT  = 1883;
const char* CMD_TOPIC     = "biometric/fingerprint/command";
const char* ENROLL_TOPIC  = "biometric/fingerprint/enrolled";
const char* DELETE_TOPIC  = "biometric/fingerprint/deleted";
const char* VERIFY_TOPIC  = "biometric/fingerprint/verified";

/* -------------------- SUPABASE SETTINGS -------------------- */
const char* SUPABASE_BASE_URL = "https://xxjkujrihaguooycpevx.supabase.co";
const char* SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4amt1anJpaGFndW9veWNwZXZ4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3NjE0ODAsImV4cCI6MjExMTMzNzQ4MH0.dgpCWnsAoI4YpxnNp2Hy0kW5MfM6klbRRFOpiAmWU2g";

/* -------------------- FINGERPRINT UART -------------------- */
constexpr int FP_RX_PIN = 22;          // sensor TX -> ESP32 RX
constexpr int FP_TX_PIN = 21;          // sensor RX -> ESP32 TX
constexpr uint32_t FP_BAUD = 57600;
constexpr size_t R307_TEMPLATE_BYTES = 512;

/* -------------------- OLED (software I2C) -------------------- */
const uint8_t OLED_SDA = 4;
const uint8_t OLED_SCL = 5;
U8G2_SSD1306_128X64_NONAME_F_SW_I2C u8g2(
    U8G2_R0, OLED_SCL, OLED_SDA, U8X8_PIN_NONE);

/* -------------------- GLOBAL OBJECTS -------------------- */
HardwareSerial fpSerial(2);
Adafruit_Fingerprint finger(&fpSerial);
WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);

/* -------------------- STATE -------------------- */
enum Command { NONE, ENROLL, VERIFY, DELETE, DISPLAY_MSG };
Command pendingCmd = NONE;
uint16_t targetSlot = 0;
bool slotProvided   = false;
String pendingLabel = "";
String pendingID    = "";
String pendingEmail = "";
int lastSupabaseCode = 0;

/* -------------------- FORWARD DECLARATIONS -------------------- */
void showMessage(const String& line1, const String& line2 = "");
void connectMqtt();
void mqttCallback(char* topic, byte* payload, unsigned int length);
void handleCommand();
void enrollFinger();
void verifyFinger();
void deleteFinger();

/* =============================================================
   STRING ESCAPE HELPER FOR JSON PAYLOADS
   ============================================================= */
String jsonEscape(const String& input) {
  String out;
  out.reserve(input.length() + 8);
  for (size_t i = 0; i < input.length(); i++) {
    char c = input[i];
    if (c == '\\') out += "\\\\";
    else if (c == '"') out += "\\\"";
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else out += c;
  }
  return out;
}

/* =============================================================
   R307 RAW PACKET HELPERS (UpChar 0x08, DownChar 0x09, Match 0x03)
   ============================================================= */
void sendR307Packet(uint8_t pid, const uint8_t* data, uint16_t dataLen) {
  uint16_t packetLen = dataLen + 2;
  uint16_t sum = pid + (packetLen >> 8) + (packetLen & 0xFF);
  for (uint16_t i = 0; i < dataLen; i++) sum += data[i];

  uint8_t hdr[9] = {
    0xEF, 0x01,
    0xFF, 0xFF, 0xFF, 0xFF,
    pid,
    (uint8_t)(packetLen >> 8),
    (uint8_t)(packetLen & 0xFF)
  };
  fpSerial.write(hdr, 9);
  if (dataLen > 0) fpSerial.write(data, dataLen);
  uint8_t chk[2] = { (uint8_t)(sum >> 8), (uint8_t)(sum & 0xFF) };
  fpSerial.write(chk, 2);
  fpSerial.flush();
}

bool readR307Packet(uint8_t& pid, uint8_t* outBuf, uint16_t& outLen, uint32_t timeoutMs = 2000) {
  uint32_t start = millis();
  uint8_t hdr[9];
  size_t idx = 0;

  while (idx < 9 && (millis() - start < timeoutMs)) {
    if (fpSerial.available()) {
      uint8_t b = fpSerial.read();
      if (idx == 0 && b != 0xEF) continue;
      if (idx == 1 && b != 0x01) { idx = 0; continue; }
      hdr[idx++] = b;
    }
  }
  if (idx < 9) return false;

  pid = hdr[6];
  uint16_t packetLen = ((uint16_t)hdr[7] << 8) | hdr[8];
  if (packetLen < 2 || packetLen > 300) return false;

  uint16_t payloadLen = packetLen - 2;
  uint16_t readCount = 0;
  while (readCount < payloadLen && (millis() - start < timeoutMs)) {
    if (fpSerial.available()) {
      uint8_t b = fpSerial.read();
      if (outBuf && readCount < outLen) outBuf[readCount] = b;
      readCount++;
    }
  }
  if (readCount < payloadLen) return false;

  uint8_t chkRead = 0;
  while (chkRead < 2 && (millis() - start < timeoutMs)) {
    if (fpSerial.available()) { fpSerial.read(); chkRead++; }
  }
  outLen = payloadLen;
  return chkRead == 2;
}

/* Extract 512-byte template from R307 CharBuffer1 into Hex String */
bool extractTemplateHexFromSensor(String& outHex) {
  while (fpSerial.available()) fpSerial.read();

  uint8_t cmd[2] = { 0x08, 0x01 }; // UpChar from CharBuffer1
  sendR307Packet(0x01, cmd, 2);

  uint8_t ackBuf[16];
  uint16_t ackLen = sizeof(ackBuf);
  uint8_t pid = 0;
  if (!readR307Packet(pid, ackBuf, ackLen) || pid != 0x07 || ackBuf[0] != 0x00) {
    Serial.println("❌ UpChar ACK failed");
    return false;
  }

  uint8_t rawTpl[R307_TEMPLATE_BYTES];
  size_t totalBytes = 0;
  uint8_t pktBuf[260];

  while (totalBytes < R307_TEMPLATE_BYTES) {
    uint16_t pktLen = sizeof(pktBuf);
    if (!readR307Packet(pid, pktBuf, pktLen, 2500)) {
      Serial.println("❌ UpChar packet timeout");
      return false;
    }
    if (pid != 0x02 && pid != 0x08) return false;

    size_t copyLen = min((size_t)pktLen, R307_TEMPLATE_BYTES - totalBytes);
    memcpy(rawTpl + totalBytes, pktBuf, copyLen);
    totalBytes += copyLen;
    if (pid == 0x08) break;
  }

  if (totalBytes != R307_TEMPLATE_BYTES) return false;

  outHex = "";
  outHex.reserve(R307_TEMPLATE_BYTES * 2);
  const char hexChars[] = "0123456789ABCDEF";
  for (size_t i = 0; i < R307_TEMPLATE_BYTES; i++) {
    outHex += hexChars[(rawTpl[i] >> 4) & 0x0F];
    outHex += hexChars[rawTpl[i] & 0x0F];
  }
  return true;
}

/* Stream Hex Template from Supabase into R307 CharBuffer2 & Match vs CharBuffer1 */
bool matchTemplateHexOnSensor(const String& tplHex) {
  if (tplHex.length() < R307_TEMPLATE_BYTES * 2) return false;

  uint8_t rawTpl[R307_TEMPLATE_BYTES];
  for (size_t i = 0; i < R307_TEMPLATE_BYTES; i++) {
    char hi = tplHex[i * 2];
    char lo = tplHex[i * 2 + 1];
    uint8_t hVal = (hi >= '0' && hi <= '9') ? (hi - '0') : ((hi & 0xDF) - 'A' + 10);
    uint8_t lVal = (lo >= '0' && lo <= '9') ? (lo - '0') : ((lo & 0xDF) - 'A' + 10);
    rawTpl[i] = (hVal << 4) | lVal;
  }

  while (fpSerial.available()) fpSerial.read();

  uint8_t downCmd[2] = { 0x09, 0x02 }; // DownChar into CharBuffer2
  sendR307Packet(0x01, downCmd, 2);

  uint8_t ackBuf[16];
  uint16_t ackLen = sizeof(ackBuf);
  uint8_t pid = 0;
  if (!readR307Packet(pid, ackBuf, ackLen) || pid != 0x07 || ackBuf[0] != 0x00) {
    return false;
  }

  for (size_t offset = 0; offset < R307_TEMPLATE_BYTES; offset += 128) {
    uint8_t dataPid = (offset + 128 >= R307_TEMPLATE_BYTES) ? 0x08 : 0x02;
    sendR307Packet(dataPid, rawTpl + offset, 128);
    delay(4);
  }

  uint8_t matchCmd[1] = { 0x03 }; // Match CharBuffer1 vs CharBuffer2
  sendR307Packet(0x01, matchCmd, 1);

  ackLen = sizeof(ackBuf);
  if (!readR307Packet(pid, ackBuf, ackLen) || pid != 0x07) {
    return false;
  }
  return ackBuf[0] == 0x00;
}

/* =============================================================
   SUPABASE CLOUD HELPERS
   ============================================================= */
bool beginSupabaseHttp(WiFiClientSecure& client, HTTPClient& http, const String& url) {
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    delay(500);
  }
  client.setInsecure();
  client.setTimeout(15000);
  client.setHandshakeTimeout(15);
  http.setReuse(false);
  http.setConnectTimeout(15000);
  http.setTimeout(15000);
  if (!http.begin(client, url)) {
    Serial.println("❌ http.begin failed for " + url);
    return false;
  }
  http.addHeader("apikey", SUPABASE_ANON_KEY);
  http.addHeader("Authorization", String("Bearer ") + SUPABASE_ANON_KEY);
  return true;
}

int findFreeCloudSlot() {
  String url = String(SUPABASE_BASE_URL) + "/rest/v1/fingerprint_templates?select=slot&order=slot.asc";
  WiFiClientSecure client;
  HTTPClient http;
  if (!beginSupabaseHttp(client, http, url)) {
    lastSupabaseCode = -1;
    return -2;
  }

  int code = http.GET();
  lastSupabaseCode = code;
  if (code != 200) {
    Serial.printf("❌ findFreeCloudSlot HTTP %d: %s\n", code, http.getString().c_str());
    http.end();
    client.stop();
    return -2;
  }
  String body = http.getString();
  http.end();
  client.stop();

  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, body)) return 0;

  bool used[300] = { false };
  for (JsonObject row : doc.as<JsonArray>()) {
    int s = row["slot"] | -1;
    if (s >= 0 && s < 300) used[s] = true;
  }
  for (int i = 0; i < 300; i++) {
    if (!used[i]) return i;
  }
  return -1;
}

bool saveTemplateToSupabase(uint16_t slot, const String& name, const String& sid, const String& email, const String& tplHex) {
  // 1. Upsert biometric template into fingerprint_templates
  {
    String url = String(SUPABASE_BASE_URL) + "/rest/v1/fingerprint_templates?on_conflict=slot";
    String payload = "{\"slot\":" + String(slot) +
                     ",\"name\":\"" + jsonEscape(name) + "\"" +
                     ",\"sid\":\"" + jsonEscape(sid) + "\"" +
                     ",\"email\":\"" + jsonEscape(email) + "\"" +
                     ",\"template_hex\":\"" + tplHex + "\"}";

    WiFiClientSecure client;
    HTTPClient http;
    if (!beginSupabaseHttp(client, http, url)) {
      lastSupabaseCode = -1;
      return false;
    }
    http.addHeader("Content-Type", "application/json");
    http.addHeader("Prefer", "return=minimal,resolution=merge-duplicates");

    int code = http.POST(payload);
    lastSupabaseCode = code;
    if (code < 200 || code >= 300) {
      String errBody = http.getString();
      Serial.printf("❌ Supabase template upload failed HTTP %d (%s): %s\n",
                    code, http.errorToString(code).c_str(), errBody.c_str());
      http.end();
      client.stop();
      return false;
    }
    Serial.printf("✅ Uploaded template to fingerprint_templates (HTTP %d)\n", code);
    http.end();
    client.stop();
  }

  // 2. Also keep student_fingerprints metadata synced (non-blocking if table differs)
  {
    String url = String(SUPABASE_BASE_URL) + "/rest/v1/student_fingerprints?on_conflict=slot";
    String payload = "{\"slot\":" + String(slot) +
                     ",\"name\":\"" + jsonEscape(name) + "\"" +
                     ",\"sid\":\"" + jsonEscape(sid) + "\"" +
                     ",\"email\":\"" + jsonEscape(email) + "\"}";

    WiFiClientSecure client;
    HTTPClient http;
    if (beginSupabaseHttp(client, http, url)) {
      http.addHeader("Content-Type", "application/json");
      http.addHeader("Prefer", "return=minimal,resolution=merge-duplicates");
      int code = http.POST(payload);
      if (code < 200 || code >= 300) {
        Serial.printf("⚠️ student_fingerprints sync HTTP %d: %s\n", code, http.getString().c_str());
      }
      http.end();
      client.stop();
    }
  }
  return true;
}

bool appendToTemporaryResultSheet(uint16_t slot, const String& name, const String& sid, const String& email) {
  String url = String(SUPABASE_BASE_URL) + "/rest/v1/attendance_result_sheet";
  String payload = "{\"slot\":" + String(slot) +
                   ",\"name\":\"" + jsonEscape(name) + "\"" +
                   ",\"sid\":\"" + jsonEscape(sid) + "\"" +
                   ",\"email\":\"" + jsonEscape(email) + "\"" +
                   ",\"status\":\"Present\"}";

  WiFiClientSecure client;
  HTTPClient http;
  if (!beginSupabaseHttp(client, http, url)) return false;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Prefer", "return=minimal");
  int code = http.POST(payload);
  if (code < 200 || code >= 300) {
    Serial.printf("❌ Result sheet insert HTTP %d: %s\n", code, http.getString().c_str());
  }
  http.end();
  client.stop();
  return code >= 200 && code < 300;
}

bool deleteFromSupabase(uint16_t slot) {
  bool ok1 = false;
  {
    WiFiClientSecure client;
    HTTPClient http;
    String url1 = String(SUPABASE_BASE_URL) + "/rest/v1/fingerprint_templates?slot=eq." + slot;
    if (beginSupabaseHttp(client, http, url1)) {
      int code = http.sendRequest("DELETE", "");
      ok1 = (code >= 200 && code < 300);
      http.end();
      client.stop();
    }
  }

  {
    WiFiClientSecure client;
    HTTPClient http;
    String url2 = String(SUPABASE_BASE_URL) + "/rest/v1/student_fingerprints?slot=eq." + slot;
    if (beginSupabaseHttp(client, http, url2)) {
      http.sendRequest("DELETE", "");
      http.end();
      client.stop();
    }
  }
  return ok1;
}

/* =============================================================
   SETUP & LOOP
   ============================================================= */
void setup() {
  Serial.begin(115200);
  u8g2.begin();
  showMessage("Booting...");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print('.');
  }
  Serial.println("\nWiFi connected");
  showMessage("Wi-Fi OK");

  fpSerial.begin(FP_BAUD, SERIAL_8N1, FP_RX_PIN, FP_TX_PIN);
  finger.begin(FP_BAUD);

  if (finger.verifyPassword()) {
    Serial.println("Fingerprint sensor detected");
    finger.emptyDatabase();
    Serial.println("R307 flash cleared (Cloud-only storage)");
    showMessage("Cloud Bio Ready", "R307 Flash: 0");
  } else {
    Serial.println("Fingerprint sensor not found");
    showMessage("Finger sensor err");
  }

  mqttClient.setKeepAlive(60);
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);
  connectMqtt();
}

void loop() {
  if (!mqttClient.connected()) connectMqtt();
  mqttClient.loop();

  if (pendingCmd != NONE) {
    handleCommand();
    pendingCmd = NONE;
  }
}

void connectMqtt() {
  while (!mqttClient.connected()) {
    String clientId = "ESP32Bio_" + String((uint32_t)ESP.getEfuseMac(), HEX);
    if (mqttClient.connect(clientId.c_str())) {
      mqttClient.subscribe(CMD_TOPIC);
    } else {
      delay(3000);
    }
  }
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String msg;
  for (unsigned int i = 0; i < length; ++i) msg += (char)payload[i];

  DynamicJsonDocument doc(256);
  if (deserializeJson(doc, msg)) return;

  const char* cmd = doc["cmd"];
  if (!cmd) return;

  slotProvided = doc.containsKey("slot");
  targetSlot   = doc["slot"] | 0;
  pendingLabel = doc["label"] | doc["name"] | "";
  pendingID    = doc["id"]   | doc["sid"]  | "";
  pendingEmail = doc["email"] | "";

  if (strcmp(cmd, "enroll") == 0)       pendingCmd = ENROLL;
  else if (strcmp(cmd, "verify") == 0)  pendingCmd = VERIFY;
  else if (strcmp(cmd, "delete") == 0)  pendingCmd = DELETE;
  else if (strcmp(cmd, "display") == 0) pendingCmd = DISPLAY_MSG;
}

void handleCommand() {
  switch (pendingCmd) {
    case ENROLL:      enrollFinger(); break;
    case VERIFY:      verifyFinger(); break;
    case DELETE:      deleteFinger(); break;
    case DISPLAY_MSG: showMessage(pendingLabel, pendingID); break;
    default: break;
  }
}

bool waitForFinger(uint32_t timeoutMs) {
  uint32_t start = millis();
  while (millis() - start < timeoutMs) {
    if (finger.getImage() == FINGERPRINT_OK) return true;
    mqttClient.loop();
    delay(50);
  }
  return false;
}

/* -------------------- ENROLL (STORE ONLY IN SUPABASE) -------------------- */
void enrollFinger() {
  showMessage("Checking Cloud...");
  if (!slotProvided) {
    int freeSlot = findFreeCloudSlot();
    if (freeSlot == -2) {
      showMessage("SB Conn Err:", String(lastSupabaseCode));
      mqttClient.publish(ENROLL_TOPIC, "{\"success\":false}");
      return;
    }
    if (freeSlot < 0) {
      showMessage("Cloud slots full");
      mqttClient.publish(ENROLL_TOPIC, "{\"success\":false}");
      return;
    }
    targetSlot = (uint16_t)freeSlot;
  }

  showMessage("Place finger (1/2)");
  if (!waitForFinger(15000) || finger.image2Tz(1) != FINGERPRINT_OK) {
    showMessage("Scan 1 failed");
    mqttClient.publish(ENROLL_TOPIC, "{\"success\":false}");
    return;
  }

  showMessage("Remove finger...");
  uint32_t rmStart = millis();
  while (millis() - rmStart < 5000) {
    if (finger.getImage() == FINGERPRINT_NOFINGER) break;
    delay(50);
  }
  delay(300);

  showMessage("Place same (2/2)");
  if (!waitForFinger(15000) || finger.image2Tz(2) != FINGERPRINT_OK) {
    showMessage("Scan 2 failed");
    mqttClient.publish(ENROLL_TOPIC, "{\"success\":false}");
    return;
  }

  if (finger.createModel() != FINGERPRINT_OK) {
    showMessage("Prints mismatch");
    mqttClient.publish(ENROLL_TOPIC, "{\"success\":false}");
    return;
  }

  showMessage("Uploading Cloud...");
  String tplHex;
  if (!extractTemplateHexFromSensor(tplHex)) {
    showMessage("Extract failed");
    mqttClient.publish(ENROLL_TOPIC, "{\"success\":false}");
    return;
  }

  if (!saveTemplateToSupabase(targetSlot, pendingLabel, pendingID, pendingEmail, tplHex)) {
    showMessage("SB Err: " + String(lastSupabaseCode));
    mqttClient.publish(ENROLL_TOPIC, "{\"success\":false}");
    return;
  }

  String enrollPayload = String("{\"success\":true,\"slot\":") + targetSlot +
                         ",\"name\":\"" + jsonEscape(pendingLabel) +
                         "\",\"sid\":\"" + jsonEscape(pendingID) +
                         "\",\"email\":\"" + jsonEscape(pendingEmail) + "\"}";
  mqttClient.publish(ENROLL_TOPIC, enrollPayload.c_str());
  showMessage("Cloud Enrolled:", pendingLabel);
}

/* -------------------- VERIFY AGAINST SUPABASE TEMPLATES -------------------- */
void verifyFinger() {
  showMessage("Scan finger...");
  if (!waitForFinger(10000)) {
    mqttClient.publish(VERIFY_TOPIC, "{\"success\":false}");
    showMessage("No finger");
    return;
  }

  if (finger.image2Tz(1) != FINGERPRINT_OK) {
    mqttClient.publish(VERIFY_TOPIC, "{\"success\":false}");
    showMessage("Scan err");
    return;
  }

  showMessage("Matching Cloud...");

  const int pageSize = 5;
  int offset = 0;

  while (true) {
    String url = String(SUPABASE_BASE_URL) +
                 "/rest/v1/fingerprint_templates?select=slot,name,sid,email,template_hex&order=slot.asc";
    WiFiClientSecure client;
    HTTPClient http;
    if (!beginSupabaseHttp(client, http, url)) {
      mqttClient.publish(VERIFY_TOPIC, "{\"success\":false}");
      showMessage("Cloud net err");
      return;
    }
    http.addHeader("Range", String(offset) + "-" + String(offset + pageSize - 1));

    int code = http.GET();
    if (code != 200 && code != 206) {
      http.end();
      client.stop();
      break;
    }
    String body = http.getString();
    http.end();
    client.stop();

    DynamicJsonDocument doc(10240);
    if (deserializeJson(doc, body)) break;
    JsonArray arr = doc.as<JsonArray>();
    if (arr.size() == 0) break;

    for (JsonObject row : arr) {
      mqttClient.loop();
      String tplHex = row["template_hex"] | "";
      if (matchTemplateHexOnSensor(tplHex)) {
        uint16_t matchedSlot = row["slot"] | 0;
        String name  = row["name"] | "Unknown";
        String sid   = row["sid"] | "";
        String email = row["email"] | "";

        appendToTemporaryResultSheet(matchedSlot, name, sid, email);
        showMessage(name, sid);

        String verifyPayload = String("{\"success\":true,\"slot\":") + matchedSlot +
                               ",\"name\":\"" + jsonEscape(name) +
                               "\",\"sid\":\"" + jsonEscape(sid) +
                               "\",\"email\":\"" + jsonEscape(email) + "\"}";
        mqttClient.publish(VERIFY_TOPIC, verifyPayload.c_str());
        return;
      }
    }

    if ((int)arr.size() < pageSize) break;
    offset += pageSize;
  }

  mqttClient.publish(VERIFY_TOPIC, "{\"success\":false}");
  showMessage("No match found");
}

/* -------------------- DELETE FROM SUPABASE -------------------- */
void deleteFinger() {
  if (deleteFromSupabase(targetSlot)) {
    String delPayload = String("{\"success\":true,\"slot\":") + targetSlot + "}";
    mqttClient.publish(DELETE_TOPIC, delPayload.c_str());
    showMessage("Deleted slot " + String(targetSlot));
  } else {
    String delPayload = String("{\"success\":false,\"slot\":") + targetSlot + "}";
    mqttClient.publish(DELETE_TOPIC, delPayload.c_str());
    showMessage("Delete err");
  }
}

void showMessage(const String& line1, const String& line2) {
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tr);
  u8g2.drawStr(0, 12, line1.c_str());
  if (line2.length()) u8g2.drawStr(0, 24, line2.c_str());
  u8g2.sendBuffer();
}