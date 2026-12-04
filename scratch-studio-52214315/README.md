# 悪魔合体｜過疎スタ × るる談所

お試しはスタジオ 52214315 の 2026-12-05 18:00〜翌03:00 JST を集計します。本番は別イベントとして扱い、特設スタジオIDと開催時間が確定したら Render の環境変数で設定します。開催案内は [主催者のScratch作品](https://scratch.mit.edu/projects/1446276557/) を参照します。

| 環境変数 | 用途 |
| --- | --- |
| MAIN_STUDIO_ID | 本番の特設スタジオ。設定するまで試運転データを本番に流用しません |
| MAIN_START / MAIN_END | 開始・終了のISO 8601時刻。日本時間なら末尾に +09:00 を指定 |
| MAIN_CONFIRMED | 日程確定時に 1 を指定 |
| DATABASE_URL | Render Postgres の内部接続URL。設定した場合は集計結果とアバターを永続化 |
| CACHE_PATH | ローカルのSQLiteファイル。既定は /tmp/akumagattai/cache.sqlite3 |

```sh
python -m pip install -r scratch-studio-52214315/requirements.txt
python scratch-studio-52214315/server.py
```

本番とお試しの集計結果を個別に保存し、サーバーの起動時に復元します。公開コメントの投稿時刻で境界を判定し、集計対象の返信は開催の8日前から終了までに作られたスレッドを巡回します。コメント本文は新着演出にだけ用い、ストレージには保存しません。

オープニングでは両スタジオの公開メンバーから選んだアバターをそれぞれ1枚のWebPにまとめています。ランキングのアバターは小さなWebPに変換し、サーバーで14日間、ブラウザーで1日間キャッシュします。
