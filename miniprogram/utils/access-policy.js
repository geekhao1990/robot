function serviceActive(user, now = Date.now()) {
  return !!user && (
    user.serviceActive === true
    || user.rewardedAdExempt === true
    || Number(user.serviceExpire) > now
  );
}
module.exports = { serviceActive, rewardedAdExempt: serviceActive };
