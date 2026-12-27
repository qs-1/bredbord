// A KY-038: DO to D2, AO to A0, + to 5V and G to GND. A clap turns the LED on D13 on, and the next one turns it off.
// Turn the trimmer until the second light on the sensor just goes out.
const int DO = 2;

volatile bool heard = false;
bool on = false;

void clapped() {
  heard = true;
}

void setup() {
  Serial.begin(115200);
  pinMode(DO, INPUT);
  pinMode(LED_BUILTIN, OUTPUT);
  // DO is high for only a few milliseconds.
  attachInterrupt(digitalPinToInterrupt(DO), clapped, RISING);
  // Where AO rests. DO goes high under 512.
  Serial.println(analogRead(A0));
}

void loop() {
  if (heard) {
    on = !on;
    digitalWrite(LED_BUILTIN, on);
    Serial.println(on ? "On" : "Off");
    delay(200);  // one clap makes DO go high several times
    heard = false;
  }
}
