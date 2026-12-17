function formatPrice(amount, currency) {
  return `${curency} ${amount.toFixed(2)}`;
}

module.exports = { formatPrice };
