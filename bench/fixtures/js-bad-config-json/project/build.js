const fs = require("fs");

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
console.log("built for port " + config.port + " with " + config.retries + " retries");
