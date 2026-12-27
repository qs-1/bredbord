// MFRC522, written for Bredbord: finds a card held to an RC522 reader, and reads and writes a MIFARE Classic's blocks.
#pragma once

#include <Arduino.h>
#include <SPI.h>

#ifndef MFRC522_SPICLOCK
#define MFRC522_SPICLOCK 4000000u
#endif

class MFRC522 {
public:
  static constexpr byte FIFO_SIZE = 64;
  static constexpr uint8_t UNUSED_PIN = UINT8_MAX;

  // The chip's registers, as the first byte on SPI has them.
  enum PCD_Register : byte {
    CommandReg = 0x1 << 1, ComIEnReg = 0x2 << 1, DivIEnReg = 0x3 << 1, ComIrqReg = 0x4 << 1, DivIrqReg = 0x5 << 1,
    ErrorReg = 0x6 << 1, Status1Reg = 0x7 << 1, Status2Reg = 0x8 << 1, FIFODataReg = 0x9 << 1,
    FIFOLevelReg = 0xa << 1, WaterLevelReg = 0xb << 1, ControlReg = 0xc << 1, BitFramingReg = 0xd << 1,
    CollReg = 0xe << 1, ModeReg = 0x11 << 1, TxModeReg = 0x12 << 1, RxModeReg = 0x13 << 1, TxControlReg = 0x14 << 1,
    TxASKReg = 0x15 << 1, TxSelReg = 0x16 << 1, RxSelReg = 0x17 << 1, RxThresholdReg = 0x18 << 1,
    DemodReg = 0x19 << 1, MfTxReg = 0x1c << 1, MfRxReg = 0x1d << 1, SerialSpeedReg = 0x1f << 1,
    CRCResultRegH = 0x21 << 1, CRCResultRegL = 0x22 << 1, ModWidthReg = 0x24 << 1, RFCfgReg = 0x26 << 1,
    GsNReg = 0x27 << 1, CWGsPReg = 0x28 << 1, ModGsPReg = 0x29 << 1, TModeReg = 0x2a << 1, TPrescalerReg = 0x2b << 1,
    TReloadRegH = 0x2c << 1, TReloadRegL = 0x2d << 1, TCounterValueRegH = 0x2e << 1, TCounterValueRegL = 0x2f << 1,
    AutoTestReg = 0x36 << 1, VersionReg = 0x37 << 1,
  };
  enum PCD_Command : byte {
    PCD_Idle = 0, PCD_Mem = 1, PCD_GenerateRandomID = 2, PCD_CalcCRC = 3, PCD_Transmit = 4, PCD_NoCmdChange = 7,
    PCD_Receive = 8, PCD_Transceive = 12, PCD_MFAuthent = 14, PCD_SoftReset = 15,
  };
  enum PCD_RxGain : byte {
    RxGain_18dB = 0x00, RxGain_23dB = 0x10, RxGain_18dB_2 = 0x20, RxGain_23dB_2 = 0x30, RxGain_33dB = 0x40,
    RxGain_38dB = 0x50, RxGain_43dB = 0x60, RxGain_48dB = 0x70, RxGain_min = 0x00, RxGain_avg = 0x40,
    RxGain_max = 0x70,
  };
  // What a card is told.
  enum PICC_Command : byte {
    PICC_CMD_REQA = 0x26, PICC_CMD_WUPA = 0x52, PICC_CMD_CT = 0x88, PICC_CMD_SEL_CL1 = 0x93, PICC_CMD_SEL_CL2 = 0x95,
    PICC_CMD_SEL_CL3 = 0x97, PICC_CMD_HLTA = 0x50, PICC_CMD_RATS = 0xE0, PICC_CMD_MF_AUTH_KEY_A = 0x60,
    PICC_CMD_MF_AUTH_KEY_B = 0x61, PICC_CMD_MF_READ = 0x30, PICC_CMD_MF_WRITE = 0xA0, PICC_CMD_MF_DECREMENT = 0xC0,
    PICC_CMD_MF_INCREMENT = 0xC1, PICC_CMD_MF_RESTORE = 0xC2, PICC_CMD_MF_TRANSFER = 0xB0, PICC_CMD_UL_WRITE = 0xA2,
  };
  enum MIFARE_Misc { MF_ACK = 0xA, MF_KEY_SIZE = 6 };
  enum PICC_Type : byte {
    PICC_TYPE_UNKNOWN, PICC_TYPE_ISO_14443_4, PICC_TYPE_ISO_18092, PICC_TYPE_MIFARE_MINI, PICC_TYPE_MIFARE_1K,
    PICC_TYPE_MIFARE_4K, PICC_TYPE_MIFARE_UL, PICC_TYPE_MIFARE_PLUS, PICC_TYPE_MIFARE_DESFIRE, PICC_TYPE_TNP3XXX,
    PICC_TYPE_NOT_COMPLETE = 0xff,
  };
  enum StatusCode : byte {
    STATUS_OK, STATUS_ERROR, STATUS_COLLISION, STATUS_TIMEOUT, STATUS_NO_ROOM, STATUS_INTERNAL_ERROR, STATUS_INVALID,
    STATUS_CRC_WRONG, STATUS_MIFARE_NACK = 0xff,
  };

  typedef struct {
    byte size;  // 4, 7 or 10
    byte uidByte[10];
    byte sak;
  } Uid;
  typedef struct {
    byte keyByte[MF_KEY_SIZE];
  } MIFARE_Key;

  Uid uid;  // the card PICC_ReadCardSerial found

  MFRC522() : MFRC522(SS, UNUSED_PIN) {}
  MFRC522(byte resetPowerDownPin) : MFRC522(SS, resetPowerDownPin) {}
  MFRC522(byte chipSelectPin, byte resetPowerDownPin)
      : _chipSelectPin(chipSelectPin), _resetPowerDownPin(resetPowerDownPin) {}

  void PCD_WriteRegister(PCD_Register reg, byte value) { PCD_WriteRegister(reg, 1, &value); }
  void PCD_WriteRegister(PCD_Register reg, byte count, byte *values) {
    choose(true);
    SPI.transfer(reg);
    for (byte i = 0; i < count; i++) SPI.transfer(values[i]);
    choose(false);
  }
  byte PCD_ReadRegister(PCD_Register reg) {
    choose(true);
    SPI.transfer(0x80 | reg);
    byte value = SPI.transfer(0);
    choose(false);
    return value;
  }
  // `rxAlign`: which bit of the first byte is the first that's new.
  void PCD_ReadRegister(PCD_Register reg, byte count, byte *values, byte rxAlign = 0) {
    if (!count) return;
    choose(true);
    SPI.transfer(0x80 | reg);
    for (byte i = 0; i < count; i++) {
      byte value = SPI.transfer(i < count - 1 ? 0x80 | reg : 0);
      byte mask = i ? 0xFF : 0xFF << rxAlign;
      values[i] = (values[i] & ~mask) | (value & mask);
    }
    choose(false);
  }
  void PCD_SetRegisterBitMask(PCD_Register reg, byte mask) { PCD_WriteRegister(reg, PCD_ReadRegister(reg) | mask); }
  void PCD_ClearRegisterBitMask(PCD_Register reg, byte mask) {
    PCD_WriteRegister(reg, PCD_ReadRegister(reg) & ~mask);
  }

  StatusCode PCD_CalculateCRC(byte *data, byte length, byte *result) {
    PCD_WriteRegister(CommandReg, PCD_Idle);
    PCD_WriteRegister(DivIrqReg, 0x04);
    PCD_WriteRegister(FIFOLevelReg, 0x80);
    PCD_WriteRegister(FIFODataReg, length, data);
    PCD_WriteRegister(CommandReg, PCD_CalcCRC);
    for (uint32_t from = millis(); millis() - from < 89;) {
      if (!(PCD_ReadRegister(DivIrqReg) & 0x04)) continue;
      PCD_WriteRegister(CommandReg, PCD_Idle);
      result[0] = PCD_ReadRegister(CRCResultRegL);
      result[1] = PCD_ReadRegister(CRCResultRegH);
      return STATUS_OK;
    }
    return STATUS_TIMEOUT;
  }

  void PCD_Init(byte resetPowerDownPin) { PCD_Init(SS, resetPowerDownPin); }
  void PCD_Init(byte chipSelectPin, byte resetPowerDownPin) {
    _chipSelectPin = chipSelectPin;
    _resetPowerDownPin = resetPowerDownPin;
    PCD_Init();
  }
  void PCD_Init() {
    pinMode(_chipSelectPin, OUTPUT);
    digitalWrite(_chipSelectPin, HIGH);
    bool woken = false;
    if (_resetPowerDownPin != UNUSED_PIN) {
      pinMode(_resetPowerDownPin, INPUT);
      if (digitalRead(_resetPowerDownPin) == LOW) {
        pinMode(_resetPowerDownPin, OUTPUT);
        digitalWrite(_resetPowerDownPin, LOW);
        delayMicroseconds(2);
        digitalWrite(_resetPowerDownPin, HIGH);
        delay(50);
        woken = true;
      }
    }
    if (!woken) PCD_Reset();
    PCD_WriteRegister(TxModeReg, 0x00);
    PCD_WriteRegister(RxModeReg, 0x00);
    PCD_WriteRegister(ModWidthReg, 0x26);
    // Its timer starts as a message ends, and gives an answer 25 ms to come.
    PCD_WriteRegister(TModeReg, 0x80);
    PCD_WriteRegister(TPrescalerReg, 0xA9);
    PCD_WriteRegister(TReloadRegH, 0x03);
    PCD_WriteRegister(TReloadRegL, 0xE8);
    PCD_WriteRegister(TxASKReg, 0x40);
    PCD_WriteRegister(ModeReg, 0x3D);
    PCD_AntennaOn();
  }
  void PCD_Reset() {
    PCD_WriteRegister(CommandReg, PCD_SoftReset);
    byte tries = 0;
    do delay(50);
    while ((PCD_ReadRegister(CommandReg) & 0x10) && ++tries < 3);
  }
  void PCD_AntennaOn() { PCD_SetRegisterBitMask(TxControlReg, 0x03); }
  void PCD_AntennaOff() { PCD_ClearRegisterBitMask(TxControlReg, 0x03); }
  byte PCD_GetAntennaGain() { return PCD_ReadRegister(RFCfgReg) & 0x70; }
  void PCD_SetAntennaGain(byte mask) {
    PCD_WriteRegister(RFCfgReg, (PCD_ReadRegister(RFCfgReg) & ~0x70) | (mask & 0x70));
  }
  void PCD_SoftPowerDown() { PCD_SetRegisterBitMask(CommandReg, 0x10); }
  void PCD_SoftPowerUp() {
    PCD_ClearRegisterBitMask(CommandReg, 0x10);
    for (uint32_t from = millis(); millis() - from < 500 && (PCD_ReadRegister(CommandReg) & 0x10);) {}
  }

  StatusCode PCD_TransceiveData(byte *sendData, byte sendLen, byte *backData, byte *backLen, byte *validBits = nullptr,
                                byte rxAlign = 0, bool checkCRC = false) {
    return PCD_CommunicateWithPICC(PCD_Transceive, 0x30, sendData, sendLen, backData, backLen, validBits, rxAlign,
                                   checkCRC);
  }
  // Sends a message, and waits till one of `waitIRq` says it's done or the timer that it isn't going to be.
  StatusCode PCD_CommunicateWithPICC(byte command, byte waitIRq, byte *sendData, byte sendLen,
                                     byte *backData = nullptr, byte *backLen = nullptr, byte *validBits = nullptr,
                                     byte rxAlign = 0, bool checkCRC = false) {
    byte framing = (rxAlign << 4) + (validBits ? *validBits : 0);
    PCD_WriteRegister(CommandReg, PCD_Idle);
    PCD_WriteRegister(ComIrqReg, 0x7F);
    PCD_WriteRegister(FIFOLevelReg, 0x80);
    PCD_WriteRegister(FIFODataReg, sendLen, sendData);
    PCD_WriteRegister(BitFramingReg, framing);
    PCD_WriteRegister(CommandReg, command);
    if (command == PCD_Transceive) PCD_WriteRegister(BitFramingReg, framing | 0x80);

    for (uint32_t from = millis();;) {
      byte irq = PCD_ReadRegister(ComIrqReg);
      if (irq & waitIRq) break;
      if ((irq & 0x01) || millis() - from > 36) return STATUS_TIMEOUT;
      delayMicroseconds(100);
    }
    byte error = PCD_ReadRegister(ErrorReg);
    if (error & 0x13) return STATUS_ERROR;
    byte bits = 0;
    if (backData && backLen) {
      byte n = PCD_ReadRegister(FIFOLevelReg);
      if (n > *backLen) return STATUS_NO_ROOM;
      *backLen = n;
      PCD_ReadRegister(FIFODataReg, n, backData, rxAlign);
      bits = PCD_ReadRegister(ControlReg) & 0x07;
      if (validBits) *validBits = bits;
    }
    if (error & 0x08) return STATUS_COLLISION;
    if (!backData || !backLen || !checkCRC) return STATUS_OK;
    if (*backLen == 1 && bits == 4) return STATUS_MIFARE_NACK;
    if (*backLen < 2 || bits) return STATUS_CRC_WRONG;
    byte crc[2];
    StatusCode status = PCD_CalculateCRC(backData, *backLen - 2, crc);
    if (status != STATUS_OK) return status;
    return backData[*backLen - 2] == crc[0] && backData[*backLen - 1] == crc[1] ? STATUS_OK : STATUS_CRC_WRONG;
  }

  StatusCode PICC_RequestA(byte *bufferATQA, byte *bufferSize) {
    return PICC_REQA_or_WUPA(PICC_CMD_REQA, bufferATQA, bufferSize);
  }
  StatusCode PICC_WakeupA(byte *bufferATQA, byte *bufferSize) {
    return PICC_REQA_or_WUPA(PICC_CMD_WUPA, bufferATQA, bufferSize);
  }
  StatusCode PICC_REQA_or_WUPA(byte command, byte *bufferATQA, byte *bufferSize) {
    if (!bufferATQA || *bufferSize < 2) return STATUS_NO_ROOM;
    PCD_ClearRegisterBitMask(CollReg, 0x80);
    byte bits = 7;
    StatusCode status = PCD_TransceiveData(&command, 1, bufferATQA, bufferSize, &bits);
    if (status != STATUS_OK) return status;
    return *bufferSize == 2 && !bits ? STATUS_OK : STATUS_ERROR;
  }

  // Asks the cards by it for their number, and picks the one that answers.
  virtual StatusCode PICC_Select(Uid *uid, byte validBits = 0) {
    PCD_ClearRegisterBitMask(CollReg, 0x80);
    uid->size = 0;
    for (byte level = 0; level < 3; level++) {
      byte buffer[9] = {(byte)(PICC_CMD_SEL_CL1 + 2 * level), 0x20};
      byte length = 5;
      StatusCode status = PCD_TransceiveData(buffer, 2, &buffer[2], &length);
      if (status != STATUS_OK) return status;
      if (length != 5 || (buffer[2] ^ buffer[3] ^ buffer[4] ^ buffer[5]) != buffer[6]) return STATUS_ERROR;
      buffer[1] = 0x70;
      status = PCD_CalculateCRC(buffer, 7, &buffer[7]);
      if (status != STATUS_OK) return status;
      byte sak[3];
      length = 3;
      status = PCD_TransceiveData(buffer, 9, sak, &length, nullptr, 0, true);
      if (status != STATUS_OK) return status;
      // A number longer than 4 bytes comes in pieces.
      bool more = sak[0] & 0x04;
      for (byte i = more ? 1 : 0; i < 4; i++) uid->uidByte[uid->size++] = buffer[2 + i];
      uid->sak = sak[0];
      if (!more) return STATUS_OK;
    }
    return STATUS_INTERNAL_ERROR;
  }

  StatusCode PICC_HaltA() {
    byte buffer[4] = {PICC_CMD_HLTA, 0};
    StatusCode status = PCD_CalculateCRC(buffer, 2, &buffer[2]);
    if (status != STATUS_OK) return status;
    // A card that has understood says nothing.
    status = PCD_TransceiveData(buffer, 4, nullptr, 0);
    return status == STATUS_TIMEOUT ? STATUS_OK : status == STATUS_OK ? STATUS_ERROR : status;
  }

  StatusCode PCD_Authenticate(byte command, byte blockAddr, MIFARE_Key *key, Uid *uid) {
    byte data[12] = {command, blockAddr};
    memcpy(&data[2], key->keyByte, MF_KEY_SIZE);
    memcpy(&data[8], &uid->uidByte[uid->size - 4], 4);
    return PCD_CommunicateWithPICC(PCD_MFAuthent, 0x10, data, sizeof(data));
  }
  void PCD_StopCrypto1() { PCD_ClearRegisterBitMask(Status2Reg, 0x08); }

  // 16 bytes and the 2 that check them, so `buffer` has room for 18.
  StatusCode MIFARE_Read(byte blockAddr, byte *buffer, byte *bufferSize) {
    if (!buffer || *bufferSize < 18) return STATUS_NO_ROOM;
    buffer[0] = PICC_CMD_MF_READ;
    buffer[1] = blockAddr;
    StatusCode status = PCD_CalculateCRC(buffer, 2, &buffer[2]);
    if (status != STATUS_OK) return status;
    return PCD_TransceiveData(buffer, 4, buffer, bufferSize, nullptr, 0, true);
  }
  StatusCode MIFARE_Write(byte blockAddr, byte *buffer, byte bufferSize) {
    if (!buffer || bufferSize < 16) return STATUS_INVALID;
    byte command[2] = {PICC_CMD_MF_WRITE, blockAddr};
    StatusCode status = PCD_MIFARE_Transceive(command, 2);
    return status == STATUS_OK ? PCD_MIFARE_Transceive(buffer, bufferSize) : status;
  }
  StatusCode MIFARE_Ultralight_Write(byte page, byte *buffer, byte bufferSize) {
    if (!buffer || bufferSize < 4) return STATUS_INVALID;
    byte command[6] = {PICC_CMD_UL_WRITE, page, buffer[0], buffer[1], buffer[2], buffer[3]};
    return PCD_MIFARE_Transceive(command, 6);
  }
  StatusCode MIFARE_Decrement(byte blockAddr, int32_t delta) {
    return twoSteps(PICC_CMD_MF_DECREMENT, blockAddr, delta);
  }
  StatusCode MIFARE_Increment(byte blockAddr, int32_t delta) {
    return twoSteps(PICC_CMD_MF_INCREMENT, blockAddr, delta);
  }
  StatusCode MIFARE_Restore(byte blockAddr) { return twoSteps(PICC_CMD_MF_RESTORE, blockAddr, 0); }
  StatusCode MIFARE_Transfer(byte blockAddr) {
    byte command[2] = {PICC_CMD_MF_TRANSFER, blockAddr};
    return PCD_MIFARE_Transceive(command, 2);
  }
  StatusCode MIFARE_GetValue(byte blockAddr, int32_t *value) {
    byte buffer[18];
    byte size = sizeof(buffer);
    StatusCode status = MIFARE_Read(blockAddr, buffer, &size);
    if (status == STATUS_OK) memcpy(value, buffer, 4);
    return status;
  }
  // The number three times over, once upside down, and where it is four times.
  StatusCode MIFARE_SetValue(byte blockAddr, int32_t value) {
    byte buffer[16];
    for (byte i = 0; i < 12; i++) buffer[i] = (byte)(value >> (8 * (i % 4))) ^ (i / 4 == 1 ? 0xFF : 0);
    for (byte i = 0; i < 4; i++) buffer[12 + i] = i % 2 ? ~blockAddr : blockAddr;
    return MIFARE_Write(blockAddr, buffer, 16);
  }

  // Sends a message with its two check bytes, to a card that only says yes or no.
  StatusCode PCD_MIFARE_Transceive(byte *sendData, byte sendLen, bool acceptTimeout = false) {
    if (!sendData || sendLen > 16) return STATUS_INVALID;
    byte buffer[18];
    memcpy(buffer, sendData, sendLen);
    StatusCode status = PCD_CalculateCRC(buffer, sendLen, &buffer[sendLen]);
    if (status != STATUS_OK) return status;
    byte size = sizeof(buffer);
    byte bits = 0;
    status = PCD_CommunicateWithPICC(PCD_Transceive, 0x30, buffer, sendLen + 2, buffer, &size, &bits);
    if (acceptTimeout && status == STATUS_TIMEOUT) return STATUS_OK;
    if (status != STATUS_OK) return status;
    if (size != 1 || bits != 4) return STATUS_ERROR;
    return buffer[0] == MF_ACK ? STATUS_OK : STATUS_MIFARE_NACK;
  }

  static const __FlashStringHelper *GetStatusCodeName(StatusCode code) {
    switch (code) {
      case STATUS_OK: return F("Success.");
      case STATUS_ERROR: return F("Error in communication.");
      case STATUS_COLLISION: return F("Collision detected.");
      case STATUS_TIMEOUT: return F("Timeout in communication.");
      case STATUS_NO_ROOM: return F("A buffer is not big enough.");
      case STATUS_INTERNAL_ERROR: return F("Internal error in the code. Should not happen.");
      case STATUS_INVALID: return F("Invalid argument.");
      case STATUS_CRC_WRONG: return F("The CRC_A does not match.");
      case STATUS_MIFARE_NACK: return F("A MIFARE PICC responded with NAK.");
      default: return F("Unknown error");
    }
  }
  static PICC_Type PICC_GetType(byte sak) {
    switch (sak & 0x7F) {
      case 0x04: return PICC_TYPE_NOT_COMPLETE;
      case 0x09: return PICC_TYPE_MIFARE_MINI;
      case 0x08: return PICC_TYPE_MIFARE_1K;
      case 0x18: return PICC_TYPE_MIFARE_4K;
      case 0x00: return PICC_TYPE_MIFARE_UL;
      case 0x10:
      case 0x11: return PICC_TYPE_MIFARE_PLUS;
      case 0x01: return PICC_TYPE_TNP3XXX;
      case 0x20: return PICC_TYPE_ISO_14443_4;
      case 0x40: return PICC_TYPE_ISO_18092;
      default: return PICC_TYPE_UNKNOWN;
    }
  }
  static const __FlashStringHelper *PICC_GetTypeName(PICC_Type type) {
    switch (type) {
      case PICC_TYPE_ISO_14443_4: return F("PICC compliant with ISO/IEC 14443-4");
      case PICC_TYPE_ISO_18092: return F("PICC compliant with ISO/IEC 18092 (NFC)");
      case PICC_TYPE_MIFARE_MINI: return F("MIFARE Mini, 320 bytes");
      case PICC_TYPE_MIFARE_1K: return F("MIFARE 1KB");
      case PICC_TYPE_MIFARE_4K: return F("MIFARE 4KB");
      case PICC_TYPE_MIFARE_UL: return F("MIFARE Ultralight or Ultralight C");
      case PICC_TYPE_MIFARE_PLUS: return F("MIFARE Plus");
      case PICC_TYPE_MIFARE_DESFIRE: return F("MIFARE DESFire");
      case PICC_TYPE_TNP3XXX: return F("MIFARE TNP3XXX");
      case PICC_TYPE_NOT_COMPLETE: return F("SAK indicates UID is not complete.");
      default: return F("Unknown type");
    }
  }

  void PCD_DumpVersionToSerial() {
    byte v = PCD_ReadRegister(VersionReg);
    Serial.print(F("Firmware Version: 0x"));
    Serial.print(v, HEX);
    Serial.println(v == 0x91 ? F(" = v1.0") : v == 0x92 ? F(" = v2.0") : F(" = (unknown)"));
    if (v == 0x00 || v == 0xFF)
      Serial.println(F("WARNING: Communication failure, is the MFRC522 properly connected?"));
  }
  void PICC_DumpDetailsToSerial(Uid *uid) {
    Serial.print(F("Card UID:"));
    printBytes(uid->uidByte, uid->size);
    Serial.println();
    Serial.print(F("Card SAK: "));
    if (uid->sak < 0x10) Serial.print('0');
    Serial.println(uid->sak, HEX);
    Serial.print(F("PICC type: "));
    Serial.println(PICC_GetTypeName(PICC_GetType(uid->sak)));
  }
  void PICC_DumpToSerial(Uid *uid) {
    PICC_DumpDetailsToSerial(uid);
    PICC_Type type = PICC_GetType(uid->sak);
    if (type == PICC_TYPE_MIFARE_MINI || type == PICC_TYPE_MIFARE_1K) {
      MIFARE_Key key;
      memset(key.keyByte, 0xFF, MF_KEY_SIZE);
      PICC_DumpMifareClassicToSerial(uid, type, &key);
    }
    Serial.println();
    PICC_HaltA();
  }
  void PICC_DumpMifareClassicToSerial(Uid *uid, PICC_Type type, MIFARE_Key *key) {
    Serial.println(F("Sector Block   0  1  2  3   4  5  6  7   8  9 10 11  12 13 14 15  AccessBits"));
    for (int8_t i = type == PICC_TYPE_MIFARE_MINI ? 4 : 15; i >= 0; i--)
      PICC_DumpMifareClassicSectorToSerial(uid, key, i);
    PICC_HaltA();
    PCD_StopCrypto1();
  }
  // A sector's blocks, the last first, with the three access bits of each at its end.
  void PICC_DumpMifareClassicSectorToSerial(Uid *uid, MIFARE_Key *key, byte sector) {
    byte bits[3] = {0, 0, 0};
    for (int8_t k = 3; k >= 0; k--) {
      byte block = sector * 4 + k;
      if (k == 3) padded(sector, 4);
      else Serial.print(F("    "));
      Serial.print(F("   "));
      padded(block, 4);
      Serial.print(F("  "));
      if (k == 3) {
        StatusCode status = PCD_Authenticate(PICC_CMD_MF_AUTH_KEY_A, block, key, uid);
        if (status != STATUS_OK) {
          Serial.print(F("PCD_Authenticate() failed: "));
          Serial.println(GetStatusCodeName(status));
          return;
        }
      }
      byte buffer[18];
      byte size = sizeof(buffer);
      StatusCode status = MIFARE_Read(block, buffer, &size);
      if (status != STATUS_OK) {
        Serial.print(F("MIFARE_Read() failed: "));
        Serial.println(GetStatusCodeName(status));
        continue;
      }
      for (byte i = 0; i < 16; i++) {
        printBytes(&buffer[i], 1);
        if (i % 4 == 3) Serial.print(' ');
      }
      if (k == 3) {
        bits[0] = buffer[7] >> 4;
        bits[1] = buffer[8] & 0xF;
        bits[2] = buffer[8] >> 4;
      }
      Serial.print(F(" [ "));
      for (byte i = 0; i < 3; i++) {
        Serial.print((bits[i] >> k) & 1);
        Serial.print(' ');
      }
      Serial.println(F("] "));
    }
  }
  // Bytes 6 to 8 of a sector's last block, from the three access bits of each of its four.
  void MIFARE_SetAccessBits(byte *buffer, byte g0, byte g1, byte g2, byte g3) {
    byte c1 = ((g3 & 4) << 1) | (g2 & 4) | ((g1 & 4) >> 1) | ((g0 & 4) >> 2);
    byte c2 = ((g3 & 2) << 2) | ((g2 & 2) << 1) | (g1 & 2) | ((g0 & 2) >> 1);
    byte c3 = ((g3 & 1) << 3) | ((g2 & 1) << 2) | ((g1 & 1) << 1) | (g0 & 1);
    buffer[0] = (~c2 & 0xF) << 4 | (~c1 & 0xF);
    buffer[1] = c1 << 4 | (~c3 & 0xF);
    buffer[2] = c3 << 4 | c2;
  }

  // Whether a card that wasn't there before is by it.
  virtual bool PICC_IsNewCardPresent() {
    byte atqa[2];
    byte size = sizeof(atqa);
    PCD_WriteRegister(TxModeReg, 0x00);
    PCD_WriteRegister(RxModeReg, 0x00);
    PCD_WriteRegister(ModWidthReg, 0x26);
    StatusCode status = PICC_RequestA(atqa, &size);
    return status == STATUS_OK || status == STATUS_COLLISION;
  }
  virtual bool PICC_ReadCardSerial() { return PICC_Select(&uid) == STATUS_OK; }

protected:
  byte _chipSelectPin;
  byte _resetPowerDownPin;

private:
  void choose(bool on) {
    if (on) SPI.beginTransaction(SPISettings(MFRC522_SPICLOCK, MSBFIRST, SPI_MODE0));
    digitalWrite(_chipSelectPin, on ? LOW : HIGH);
    if (!on) SPI.endTransaction();
  }
  StatusCode twoSteps(byte command, byte blockAddr, int32_t data) {
    byte first[2] = {command, blockAddr};
    StatusCode status = PCD_MIFARE_Transceive(first, 2);
    // No answer to the second is a yes.
    return status == STATUS_OK ? PCD_MIFARE_Transceive((byte *)&data, 4, true) : status;
  }
  static void printBytes(byte *bytes, byte count) {
    for (byte i = 0; i < count; i++) {
      Serial.print(bytes[i] < 0x10 ? F(" 0") : F(" "));
      Serial.print(bytes[i], HEX);
    }
  }
  static void padded(byte n, byte width) {
    for (byte i = n < 10 ? 1 : 2; i < width; i++) Serial.print(' ');
    Serial.print(n);
  }
};
