const { formatPrice } = require("./price");

const line = formatPrice(12.5, "EUR");
if (line !== "EUR 12.50") {
  console.error("Unexpected price line: " + line);
  process.exit(1);
}
console.log("built: " + line);
