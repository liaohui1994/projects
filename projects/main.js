const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
// 引入自动更新组件
const { autoUpdater } = require('electron-updater');

function createWindow () {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: false, // 保持关闭，让导航生效
      contextIsolation: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, '.cozeproj', 'prototype', 'mobile', 'home.html'));
}

app.whenReady().then(() => {
  createWindow();

  // 软件启动时，默默在后台检查有没有新版本
  autoUpdater.checkForUpdatesAndNotify();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// 当新版本在后台下载完毕时，触发这个弹窗
autoUpdater.on('update-downloaded', () => {
  dialog.showMessageBox({
    type: 'info',
    title: '发现新版本',
    message: '新版本已经下载完毕，是否现在重启体验最新版？',
    buttons: ['立即重启更新', '稍后再说']
  }).then((buttonIndex) => {
    if (buttonIndex.response === 0) {
      // 用户点击“立即重启”，则自动安装并重启
      autoUpdater.quitAndInstall();
    }
  });
});