// Pages are numbered from 1.
function paginate(items, page, size) {
  const start = page * size;
  return items.slice(start, start + size);
}

module.exports = { paginate };
