// A tilt switch from D2 to GND, either way round. Leant over it opens, and the pin's pull-up takes D2 high.
const int TILT = 2;
bool wasTilted = false;

void setup() {
  Serial.begin(115200);
  pinMode(TILT, INPUT_PULLUP);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  bool tilted = digitalRead(TILT) == HIGH;
  digitalWrite(LED_BUILTIN, tilted ? HIGH : LOW);
  if (tilted != wasTilted) {
    wasTilted = tilted;
    Serial.println(tilted ? "Tilted" : "Upright");
  }
  delay(50);  // the balls rattle for a moment
}
