const { slugify } = require("./utils/slug");

const slug = slugify("Hello, World!");
if (slug !== "hello-world") {
  console.error("Unexpected slug: " + slug);
  process.exit(1);
}
console.log("built: " + slug);
