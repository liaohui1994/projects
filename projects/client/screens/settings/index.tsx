import { View, Text, TouchableOpacity, ScrollView, Alert } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { FontAwesome6 } from '@expo/vector-icons';

export default function SettingsScreen() {
  const router = useSafeRouter();

  const handleLogout = () => {
    Alert.alert('确认退出', '确定要退出登录吗？', [
      { text: '取消', style: 'cancel' },
      { text: '退出登录', style: 'destructive', onPress: () => console.log('退出登录') },
    ]);
  };

  return (
    <Screen>
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* 顶部标题 */}
        <View className="px-4 pt-2 pb-4">
          <Text className="text-xl font-bold text-white">个人设置</Text>
        </View>

        {/* 账号信息 */}
        <View className="px-4 mb-4">
          <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
            <View className="flex-row items-center gap-4">
              <View className="w-14 h-14 rounded-full items-center justify-center" style={{ backgroundColor: 'rgba(124, 92, 255, 0.2)' }}>
                <Text className="text-xl font-bold text-[#7C5CFF]">小</Text>
              </View>
              <View className="flex-1">
                <Text className="text-base font-semibold text-white">小初</Text>
                <Text className="text-xs text-[#9AA7C7] mt-1">创意科技企业</Text>
                <View className="flex-row items-center gap-2 mt-1">
                  <View className="px-2 py-0.5 rounded-md" style={{ backgroundColor: 'rgba(124, 92, 255, 0.2)' }}>
                    <Text className="text-xs text-[#7C5CFF]">管理员</Text>
                  </View>
                </View>
              </View>
            </View>
          </View>
        </View>

        {/* 通知设置 */}
        <View className="px-4 mb-4">
          <Text className="text-sm font-medium text-[#9AA7C7] mb-3 ml-1">通知设置</Text>
          <View className="rounded-2xl overflow-hidden" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
            {[
              { icon: 'bell', label: '推送通知', value: true },
              { icon: 'envelope', label: '新消息提醒', value: true },
              { icon: 'chart-bar', label: '统计日报', value: false },
            ].map((item, index) => (
              <View
                key={item.label}
                className="flex-row items-center justify-between p-4"
                style={{ borderBottomWidth: index < 2 ? 1 : 0, borderBottomColor: 'rgba(255, 255, 255, 0.08)' }}
              >
                <View className="flex-row items-center gap-3">
                  <View className="w-8 h-8 rounded-lg items-center justify-center" style={{ backgroundColor: 'rgba(124, 92, 255, 0.15)' }}>
                    <FontAwesome6 name={item.icon as any} size={14} color="#7C5CFF" />
                  </View>
                  <Text className="text-sm text-white">{item.label}</Text>
                </View>
                <View className={`w-10 h-6 rounded-full items-center justify-center`}
                  style={{ backgroundColor: item.value ? '#7C5CFF' : 'rgba(255, 255, 255, 0.1)' }}>
                  <View className={`w-4 h-4 rounded-full`} style={{ backgroundColor: item.value ? 'white' : '#9AA7C7', marginLeft: item.value ? 14 : -14 }} />
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* 功能设置 */}
        <View className="px-4 mb-4">
          <Text className="text-sm font-medium text-[#9AA7C7] mb-3 ml-1">功能设置</Text>
          <View className="rounded-2xl overflow-hidden" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
            {[
              { icon: 'moon', label: '深色模式', subLabel: '跟随系统' },
              { icon: 'message', label: '消息记录', route: 'messages' },
              { icon: 'bell-slash', label: '免打扰设置', route: 'do-not-disturb' },
              { icon: 'users', label: '话术组管理', route: 'script-groups' },
            ].map((item, index) => (
              <TouchableOpacity
                key={item.label}
                className="flex-row items-center justify-between p-4"
                style={{ borderBottomWidth: index < 3 ? 1 : 0, borderBottomColor: 'rgba(255, 255, 255, 0.08)' }}
                onPress={() => item.route && router.push(`/${item.route}`)}
              >
                <View className="flex-row items-center gap-3">
                  <View className="w-8 h-8 rounded-lg items-center justify-center" style={{ backgroundColor: 'rgba(105, 231, 255, 0.15)' }}>
                    <FontAwesome6 name={item.icon as any} size={14} color="#69E7FF" />
                  </View>
                  <View>
                    <Text className="text-sm text-white">{item.label}</Text>
                    {item.subLabel && <Text className="text-xs text-[#9AA7C7]">{item.subLabel}</Text>}
                  </View>
                </View>
                {item.route && <FontAwesome6 name="chevron-right" size={14} color="#9AA7C7" />}
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 关于我们 */}
        <View className="px-4 mb-4">
          <Text className="text-sm font-medium text-[#9AA7C7] mb-3 ml-1">关于我们</Text>
          <View className="rounded-2xl overflow-hidden" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
            {[
              { icon: 'info-circle', label: '版本号', value: 'v2.1.0' },
              { icon: 'file-alt', label: '用户协议', showArrow: true },
              { icon: 'headset', label: '联系客服', value: '400-888-8888', showArrow: true },
            ].map((item, index) => (
              <TouchableOpacity
                key={item.label}
                className="flex-row items-center justify-between p-4"
                style={{ borderBottomWidth: index < 2 ? 1 : 0, borderBottomColor: 'rgba(255, 255, 255, 0.08)' }}
              >
                <View className="flex-row items-center gap-3">
                  <View className="w-8 h-8 rounded-lg items-center justify-center" style={{ backgroundColor: 'rgba(255, 184, 77, 0.15)' }}>
                    <FontAwesome6 name={item.icon as any} size={14} color="#FFB84D" />
                  </View>
                  <Text className="text-sm text-white">{item.label}</Text>
                </View>
                <View className="flex-row items-center gap-2">
                  {item.value && <Text className="text-xs text-[#9AA7C7]">{item.value}</Text>}
                  {item.showArrow && <FontAwesome6 name="chevron-right" size={14} color="#9AA7C7" />}
                </View>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 退出登录 */}
        <View className="px-4 pb-8">
          <TouchableOpacity 
            className="p-4 rounded-2xl items-center" 
            style={{ backgroundColor: 'rgba(255, 107, 107, 0.15)', borderWidth: 1, borderColor: 'rgba(255, 107, 107, 0.3)' }}
            onPress={handleLogout}
          >
            <Text className="text-sm font-medium text-[#FF6B6B]">退出登录</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </Screen>
  );
}
