/*
 * 早期主题初始化：必须在首屏绘制前同步执行，避免深色模式闪烁。
 * 独立文件而非内联脚本，以便控制台启用严格 CSP（script-src 'self'）。
 */
(() => {
  try {
    const stored = localStorage.getItem("cloudwarden.theme");
    const theme =
      stored === "light" || stored === "dark"
        ? stored
        : matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.theme = theme;
  } catch {
    document.documentElement.classList.remove("dark");
  }
})();
