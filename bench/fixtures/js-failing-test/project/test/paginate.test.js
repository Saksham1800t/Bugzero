const test = require("node:test");
const assert = require("node:assert");
const { paginate } = require("../src/paginate");

const items = [1, 2, 3, 4, 5];

test("returns the first page", () => {
  assert.deepStrictEqual(paginate(items, 1, 2), [1, 2]);
});

test("returns a short last page", () => {
  assert.deepStrictEqual(paginate(items, 3, 2), [5]);
});
