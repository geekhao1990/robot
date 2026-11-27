// Signature support has been removed. Purge old fields before saving user records.
function ensureProfileSignature(user) {
  if (!user) return false;
  let changed = false;
  for (const key of ['desc', 'profileDescCustomized']) {
    if (Object.prototype.hasOwnProperty.call(user, key)) { delete user[key]; changed = true; }
  }
  return changed;
}
module.exports = { ensureProfileSignature };
