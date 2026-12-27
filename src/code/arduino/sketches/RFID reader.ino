// An RC522: SDA to D10, SCK to D13, MOSI to D11, MISO to D12, RST to D9, 3.3V to 3V3 and GND to GND.
// It prints the number of each card held to it. The card in UNLOCKS turns the LED on D8 on, and any other turns it off.
#include <SPI.h>
#include <MFRC522.h>

const byte UNLOCKS[] = {0x5A, 0x1C, 0x9E, 0x33};
const int LED = 8;

MFRC522 reader(10, 9);

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  SPI.begin();
  reader.PCD_Init();
  reader.PCD_DumpVersionToSerial();
}

void loop() {
  if (!reader.PICC_IsNewCardPresent() || !reader.PICC_ReadCardSerial()) return;
  for (byte i = 0; i < reader.uid.size; i++) {
    if (reader.uid.uidByte[i] < 0x10) Serial.print('0');
    Serial.print(reader.uid.uidByte[i], HEX);
    Serial.print(' ');
  }
  bool known = memcmp(reader.uid.uidByte, UNLOCKS, sizeof(UNLOCKS)) == 0;
  Serial.println(known ? "Open" : "Not known");
  digitalWrite(LED, known);

  // The card says nothing more until it is taken away and held to the reader again.
  reader.PICC_HaltA();
}
