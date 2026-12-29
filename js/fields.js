// 欄位定義（formModal 的 fields）的共用規則：表單視窗（ui.js）和你自己的資料規則都用這裡，
// 才不會「畫面上藏起來」和「資料上算不算」各寫一套。純函式、不碰畫面，測試在 test/core.test.mjs。

const val = (values, k) => values[k] ?? '';

/** 這一欄要不要出現。showIf：{ 欄位: [值] } 全部符合才出現；hideIf：{ 欄位: [值] } 符合任一就藏起來 */
export function fieldVisible(field, values) {
  if (field.showIf && !Object.entries(field.showIf).every(([k, vals]) => vals.includes(val(values, k)))) return false;
  if (field.hideIf && Object.entries(field.hideIf).some(([k, vals]) => vals.includes(val(values, k)))) return false;
  return true;
}

/** 這一欄的標題。labelIf：{ 欄位: { 值: 換成的標題 } }（只看一個欄位），沒對到就是 label */
export function fieldLabel(field, values) {
  const [k, labels] = Object.entries(field.labelIf ?? {})[0] ?? [];
  return (k && labels[val(values, k)]) || field.label;
}

/**
 * 打開表單後改過的欄位：{ 欄位: 現在的值 }（值都當字串比，null／undefined 跟 '' 一樣）。initial 沒有的欄位也算改過。
 * formModal 用它判斷「填了東西」（按關閉時先問）；存檔時只寫改過的欄位，另一台同時改了別的欄位就不會被蓋回去：
 *   onSave(v, form, initial) { if (id) db.update('items', id, changedFields(initial, v)); else db.insert('items', v); }
 */
export function changedFields(initial, now) {
  const out = {};
  for (const [k, v] of Object.entries(now)) {
    if (!initial || !(k in initial) || String(v ?? '') !== String(initial[k] ?? '')) out[k] = v;
  }
  return out;
}
