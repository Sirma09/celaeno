// 画面の入口。いまは見た目（CSS）を読み込むだけ。
// Vite はビルド時に、この import を <link rel="stylesheet"> に変えて別ファイルとして出力する。
// そのため、HTML の中にスタイルを直接書く必要がなく、CSP の style-src 'self' のままで動く。
import "./style.css";
