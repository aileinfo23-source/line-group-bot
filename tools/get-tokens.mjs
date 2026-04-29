/**
 * Google OAuth 認証フローを実行して credentials/tokens.json を生成する
 * 実行: node tools/get-tokens.mjs
 *
 * 流れ:
 *   1. ローカルサーバーを起動してリダイレクト URI を待ち受け
 *   2. ブラウザで Google の同意画面を開く
 *   3. 同意後、コールバックで code を受け取り、トークンに交換
 *   4. credentials/tokens.json に保存
 */

import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { createServer } from "http";
import { google } from "googleapis";
import dotenv from "dotenv";
import { exec } from "child_process";

const PROJECT_ROOT = join(dirname(import.meta.url.replace("file://", "")), "..");
dotenv.config({ path: join(PROJECT_ROOT, ".env") });

const TOKENS_PATH = process.env.GOOGLE_TOKENS_PATH || join(PROJECT_ROOT, "credentials", "tokens.json");
const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

function openBrowser(url) {
  const cmd =
    process.platform === "darwin" ? `open "${url}"` :
    process.platform === "win32" ? `start "" "${url}"` :
    `xdg-open "${url}"`;
  exec(cmd, () => {});
}

async function main() {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    console.error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET が .env に設定されていません");
    process.exit(1);
  }

  // 空きポートでサーバーを起動してから OAuth URL を生成する
  const { server, port } = await new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      resolve({ server: s, port: addr.port });
    });
  });

  const REDIRECT_URI = `http://localhost:${port}/oauth2callback`;

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    REDIRECT_URI
  );

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
  });

  console.log("ブラウザで認証画面を開きます...");
  console.log("もしブラウザが自動で開かない場合、以下のURLを手動で開いてください:");
  console.log(authUrl);
  console.log("");

  const code = await new Promise((resolve, reject) => {
    server.on("request", (req, res) => {
      try {
        const url = new URL(req.url, REDIRECT_URI);
        if (url.pathname !== "/oauth2callback") {
          res.writeHead(404);
          res.end();
          return;
        }
        const code = url.searchParams.get("code");
        const error = url.searchParams.get("error");
        if (error) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(`<h1>エラー: ${error}</h1>`);
          server.close();
          reject(new Error(error));
          return;
        }
        if (!code) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<h1>code がありません</h1>");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`
          <!doctype html>
          <html><body style="font-family: sans-serif; padding: 40px;">
            <h1>✅ 認証成功</h1>
            <p>このタブを閉じてターミナルに戻ってください。</p>
          </body></html>
        `);
        server.close();
        resolve(code);
      } catch (e) {
        reject(e);
      }
    });
    openBrowser(authUrl);
  });

  console.log("認証コードを受け取りました。トークンに交換中...");

  const { tokens } = await oauth2Client.getToken(code);

  if (!tokens.refresh_token) {
    console.warn("⚠️  refresh_token が取得できませんでした。");
    console.warn("   Google アカウントの 'アプリへのアクセス' から既存の許可を一度取り消してから再実行してください:");
    console.warn("   https://myaccount.google.com/permissions");
  }

  // credentials/ ディレクトリを作成
  const tokensDir = dirname(TOKENS_PATH);
  if (!existsSync(tokensDir)) {
    mkdirSync(tokensDir, { recursive: true });
  }

  writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2));
  console.log(`✅ トークンを保存しました: ${TOKENS_PATH}`);
  console.log("");
  console.log("次のステップ: node tools/init-spreadsheet.mjs");
}

main().catch((err) => {
  console.error("エラー:", err.message);
  process.exit(1);
});
