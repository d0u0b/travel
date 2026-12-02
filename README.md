# 旅程手帖

記錄旅行行程的手機網頁（PWA）。可以加到主畫面，離線也能看。

- 首頁：滑動瀏覽每趟旅程的封面，右上角搜尋旅程、地點、餐廳
- 旅程：每天一張卡片（日期、天氣、當天重點），另有「清單」和「筆記」
- 每一天：地點時間軸，點開看交通、價錢、Google 地圖導航和吃什麼
- 右下角 ✎ 進入編輯模式，可以改封面、每天的內容、地點、清單和筆記
- 設定裡可以匯出 / 匯入 JSON，換手機或備份用

## 資料

- 內建資料在 `data/trips.json`，第一次開啟時載入
- 之後的修改存在瀏覽器（localStorage），不會自動同步到其他裝置
- 在 `data/trips.json` 新增旅程，下次開啟會自動加進來；已存在的旅程不會被覆蓋（要用「設定 → 重設為原始資料」）

## 開發

不需要 build。用任何靜態伺服器打開資料夾即可：

```sh
python3 -m http.server 8000
```

- `app.js`：Preact + htm（`vendor/preact-htm.js`，已放在 repo 裡，離線可用）
- `sw.js`：離線快取。改了檔案後把裡面的 `V` 版本號加一，手機才會拿到新版
- 部署：GitHub Pages，Settings → Pages → Deploy from a branch → `main` / root
