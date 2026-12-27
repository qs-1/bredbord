// A KY-040: CLK to D2, DT to D3, SW to D4, + to 5V and GND to GND. Turn it to count, push it to start again from 0.
const int CLK = 2;
const int DT = 3;
const int SW = 4;

int count = 0;
int lastClk = HIGH;
bool wasPressed = false;

void setup() {
  Serial.begin(115200);
  pinMode(CLK, INPUT);
  pinMode(DT, INPUT);
  // Nothing on the board pulls SW up.
  pinMode(SW, INPUT_PULLUP);
}

void loop() {
  int clk = digitalRead(CLK);
  // As CLK goes low, DT is still high when it turns clockwise, and already low the other way.
  if (clk == LOW && lastClk == HIGH) {
    count += digitalRead(DT) == HIGH ? 1 : -1;
    Serial.println(count);
  }
  lastClk = clk;

  bool pressed = digitalRead(SW) == LOW;
  if (pressed && !wasPressed) {
    count = 0;
    Serial.println("Back to 0");
    delay(20);  // its contacts settle
  }
  wasPressed = pressed;
}
