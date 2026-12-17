async function fetchUser(id) {
  return { id, name: "Ada" };
}

async function greeting(id) {
  const user = fetchUser(id);
  return "Hello, " + user.name + "!";
}

module.exports = { fetchUser, greeting };
