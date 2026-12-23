// A passive buzzer: + to D8, − to GND. It plays the notes tone() makes.
#include <pitches.h>

const int BUZZER = 8;
const int NOTES[] = {NOTE_C4, NOTE_G3, NOTE_G3, NOTE_A3, NOTE_G3, REST, NOTE_B3, NOTE_C4};
const int LENGTHS[] = {4, 8, 8, 4, 4, 4, 4, 4};  // quarters and eighths

void setup() {
}

void loop() {
  for (int i = 0; i < 8; i++) {
    int length = 1000 / LENGTHS[i];
    if (NOTES[i]) {
      tone(BUZZER, NOTES[i], length);
    }
    delay(length * 13 / 10);  // a little gap between notes
  }
  delay(1000);
}
