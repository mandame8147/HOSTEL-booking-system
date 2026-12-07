function registerNumericId(router) {
  router.param('id', (req, res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    return next();
  });
}

module.exports = { registerNumericId };
