import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LogBox } from 'react-native';
import Toast from 'react-native-toast-message';
import { Provider } from '@/components/Provider';
import { useAutoUpdate } from '@/hooks/useAutoUpdate';
import '../global.css';

LogBox.ignoreLogs([
  "TurboModuleRegistry.getEnforcing(...): 'RNMapsAirModule' could not be found",
]);

// 自动更新组件
function UpdateChecker() {
  useAutoUpdate();
  return null;
}

export default function RootLayout() {
  return (
    <Provider>
      <UpdateChecker />
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          animation: 'slide_from_right',
          gestureEnabled: true,
          gestureDirection: 'horizontal',
          headerShown: false
        }}
      >
        <Stack.Screen name="index" options={{ title: "" }} />
        <Stack.Screen name="(tabs)" options={{ title: "" }} />
        <Stack.Screen name="accounts" options={{ title: "账号管理" }} />
        <Stack.Screen name="rule-edit" options={{ title: "规则编辑" }} />
        <Stack.Screen name="templates" options={{ title: "模板中心" }} />
        <Stack.Screen name="script-groups" options={{ title: "话术组" }} />
        <Stack.Screen name="messages" options={{ title: "消息记录" }} />
        <Stack.Screen name="do-not-disturb" options={{ title: "免打扰" }} />
      </Stack>
      <Toast />
    </Provider>
  );
}
