document.addEventListener('DOMContentLoaded', () => {
  const hint = document.querySelector('#psd-editor [data-psd="empty"] p');
  if (hint) hint.textContent = '选择电脑上的 PSD 文件，开始编辑图层。';
}, { once: true });
