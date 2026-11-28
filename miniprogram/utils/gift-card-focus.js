function clearTimers(component) {
  (component._giftInputFocusTimers || []).forEach(timer => clearTimeout(timer));
  component._giftInputFocusTimers = [];
  component._giftInputFocusGeneration = (component._giftInputFocusGeneration || 0) + 1;
}

function focusInput(component) {
  clearTimers(component);
  const generation = component._giftInputFocusGeneration;
  const renderTimer = setTimeout(() => {
    if (generation !== component._giftInputFocusGeneration || !component.data.giftModalVisible) return;
    const timer = setTimeout(() => {
      if (generation !== component._giftInputFocusGeneration || !component.data.giftModalVisible) return;
      component.setData({ giftInputFocused: true });
      component._giftInputFocusTimers = [];
    }, 30);
    component._giftInputFocusTimers.push(timer);
  }, 0);
  component._giftInputFocusTimers.push(renderTimer);
}

module.exports = { clearTimers, focusInput };
