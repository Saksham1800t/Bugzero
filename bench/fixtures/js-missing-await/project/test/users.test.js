const test = require("node:test");
const assert = require("node:assert");
const { greeting } = require("../src/users");

test("greets the user by name", async () => {
  assert.strictEqual(await greeting(1), "Hello, Ada!");
});
