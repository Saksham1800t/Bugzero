const { label } = require("./label");
const { total } = require("./cart");

const items = [
  { price: 10, qty: 2 },
  { price: 5, qty: 3 },
];

console.log(label("order") + ": " + total(items));
if (total(items) !== 35) {
  console.error("Total is " + total(items) + ", expected 35");
  process.exit(1);
}
