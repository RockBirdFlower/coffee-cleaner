function average(list) {
  return list.reduce((sum, n) => sum + n, 0) / list.length;
}

module.exports = { average };
