import { useEffect, useState } from 'react';
import * as Updates from 'expo-updates';
import { Alert } from 'react-native';

/**
 * 自动更新 hook
 * 应用启动时自动检查更新，发现新版本自动下载
 */
export function useAutoUpdate() {
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    isAvailable: boolean;
    version?: string;
  }>({ isAvailable: false });

  useEffect(() => {
    checkForUpdates();
  }, []);

  async function checkForUpdates() {
    try {
      // 检查是否有可用的更新
      const update = await Updates.checkForUpdateAsync();

      if (update.isAvailable) {
        setUpdateInfo({
          isAvailable: true,
          version: (update.manifest as any)?.version || '新版本',
        });

        // 下载更新
        await downloadUpdate();
      }
    } catch (error) {
      console.log('检查更新失败:', error);
    }
  }

  async function downloadUpdate() {
    try {
      setIsUpdating(true);

      // 显示下载进度
      await Updates.fetchUpdateAsync();

      // 下载完成，提示用户重启
      Alert.alert(
        '更新已下载',
        '新版本已下载完成，下次打开应用时将自动使用新版本。',
        [{ text: '知道了' }]
      );
    } catch (error) {
      console.log('下载更新失败:', error);
    } finally {
      setIsUpdating(false);
    }
  }

  return {
    isUpdating,
    updateInfo,
    checkForUpdates,
  };
}
