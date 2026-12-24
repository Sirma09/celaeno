// Vite の `?raw` で読み込んだファイルは、中身の文字列になる。その型を TypeScript に教える
// （test/fixtures/ の見本データと、migrations/ の SQL を読むのに使う）
declare module "*?raw" {
  const content: string;
  export default content;
}
