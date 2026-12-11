/*
 * 禁止双指缩放/手势缩放，保持移动端控制台体验一致。
 * 独立文件而非内联脚本，以便控制台启用严格 CSP（script-src 'self'）。
 */
(() => {
  const prevent = (event) => event.preventDefault();
  document.addEventListener("gesturestart", prevent);
  document.addEventListener("gesturechange", prevent);
  document.addEventListener("gestureend", prevent);
  document.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length > 1) event.preventDefault();
    },
    { passive: false }
  );
})();
