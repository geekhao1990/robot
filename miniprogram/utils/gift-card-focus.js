function clearTimers(context) {
  (context._giftInputFocusTimers || []).forEach(clearTimeout);
  context._giftInputFocusTimers = [];
}

function requestKeyboard(context) {
  if (typeof wx === 'undefined' || typeof wx.showKeyboard !== 'function') return;
  try {
    wx.showKeyboard({
      defaultValue: context.data.giftCode || '',
      maxLength: 80,
      multiple: false,
      fail() {},
    });
  } catch (error) {}
}

function schedule(context) {
  clearTimers(context);
  context._giftInputFocusConfirmed = false;
  const focusOnce = () => {
    if (!context.data.giftModalVisible || context.data.redeemingGift || context._giftInputFocusConfirmed) return;
    context.setData({ giftInputFocused: false }, () => {
      const enableFocus = () => {
        if (!context.data.giftModalVisible || context.data.redeemingGift || context._giftInputFocusConfirmed) return;
        context.setData({ giftInputFocused: true }, () => requestKeyboard(context));
      };
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(enableFocus);
      else setTimeout(enableFocus, 20);
    });
  };
  context._giftInputFocusTimers = [
    setTimeout(focusOnce, 0),
    setTimeout(focusOnce, 180),
    setTimeout(focusOnce, 450),
  ];
}

function confirm(context) {
  context._giftInputFocusConfirmed = true;
  clearTimers(context);
}

function stop(context) {
  clearTimers(context);
  context._giftInputFocusConfirmed = false;
  context.setData({ giftInputFocused: false });
}

module.exports = { schedule, confirm, stop };
