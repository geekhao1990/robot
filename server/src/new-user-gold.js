function grantNewUserGold(user, now = Date.now()) {
  // Gold is available to every registered user after a rewarded ad. Only the
  // legacy dark-fund trial remains as a new-user gift.
  if (!user || user.darkFundTrialChecked || Number(user.goldExpire)>0
      || user.goldOpenedAt || user.goldActivatedAt || user.newUserGoldGiftAt) return false;
  user.darkFundTrialChecked=true;
  user.darkFundTrialRemaining=4;
  user.darkFundTrialGranted=4;
  return true;
}
module.exports={grantNewUserGold};
