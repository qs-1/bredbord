// A 10 kOhm thermistor and a 10 kOhm resistor in a row from 5V to GND, with A0 between the two:
// 5V, resistor, A0, thermistor, GND.
const float RESISTOR = 10000;
// From the thermistor's datasheet: its resistance at 25 C, and how steeply that falls.
const float AT_25 = 10000;
const float B = 3950;

void setup() {
  Serial.begin(115200);
}

void loop() {
  int level = analogRead(A0);
  // The two share the 5 V in proportion to their resistances.
  float ohms = RESISTOR * level / (1023.0 - level);
  float kelvin = 1 / (1 / 298.15 + log(ohms / AT_25) / B);
  Serial.print(kelvin - 273.15, 1);
  Serial.println(" C");
  delay(500);
}
