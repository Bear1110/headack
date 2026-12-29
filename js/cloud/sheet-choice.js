// 選（或換）資料表時，這台電腦上的資料怎麼辦。規則只寫在這裡：js/cloud/sync.js 照它做，選表視窗（app.js chooseSheet）照它寫說明。
// 純函式，node --test 測（test/sheet-choice.test.mjs）。
//
// row（這台的資料跟試算表的關係，sync.sheetState）：'none' 還沒有表｜'using' 正在用 A｜'lost' A 打不開
// pick（選了什麼）：'same' 資料原本那份 A｜'other' 別份現有的｜'new' 建立新的
// 結果：'keep' 保留、還沒上傳的修改併進去｜'replace' 換成那份的內容｜'upload' 整份放進新表｜'empty' 新表從空的開始
const TABLE = {
  none: { same: 'keep', other: 'keep', new: 'upload' }, // 第一次選：沒有 A，same 不會出現
  using: { same: 'keep', other: 'replace', new: 'empty' }, // 主動換表
  lost: { same: 'keep', other: 'replace', new: 'upload' }, // 打不開 A：選回 A 或建立新的都保留這台的資料
};

export const choiceEffect = (row, pick) => TABLE[row][pick];
