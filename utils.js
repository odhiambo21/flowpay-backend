function generateTxId() {
  return `fp_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

module.exports = { generateTxId };