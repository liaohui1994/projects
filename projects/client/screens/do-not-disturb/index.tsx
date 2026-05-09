import { View, Text, TouchableOpacity, ScrollView, Switch, Alert } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { useState } from 'react';
import { FontAwesome6 } from '@expo/vector-icons';

interface ExceptionContact {
  id: string;
  name: string;
  type: 'contact' | 'group';
}

export default function DoNotDisturbScreen() {
  const router = useSafeRouter();

  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [workdayEnabled, setWorkdayEnabled] = useState(true);
  const [workdayStart, setWorkdayStart] = useState('22:00');
  const [workdayEnd, setWorkdayEnd] = useState('08:00');
  const [weekendEnabled, setWeekendEnabled] = useState(true);
  const [weekendStart, setWeekendStart] = useState('23:00');
  const [weekendEnd, setWeekendEnd] = useState('10:00');

  const [exceptions, setExceptions] = useState<ExceptionContact[]>([
    { id: '1', name: '张总（重要客户）', type: 'contact' },
    { id: '2', name: '李明（老板）', type: 'contact' },
    { id: '3', name: '紧急联系人', type: 'contact' },
    { id: '4', name: '家庭群', type: 'group' },
    { id: '5', name: '项目沟通群', type: 'group' },
  ]);

  const removeException = (id: string) => {
    setExceptions(exceptions.filter(e => e.id !== id));
  };

  const handleSave = () => {
    Alert.alert('保存成功', '免打扰设置已保存');
    router.back();
  };

  return (
    <Screen>
      <View className="flex-1">
        {/* 顶部导航 */}
        <View className="flex-row items-center justify-between px-4 pt-2 pb-3">
          <TouchableOpacity className="w-10 h-10 rounded-full items-center justify-center" onPress={() => router.back()}>
            <FontAwesome6 name="arrow-left" size={18} color="white" />
          </TouchableOpacity>
          <Text className="text-base font-semibold text-white">免打扰设置</Text>
          <View className="w-10" />
        </View>

        <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
          {/* 全局免打扰 */}
          <View className="mb-4">
            <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-3">
                  <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: 'rgba(255, 107, 107, 0.2)' }}>
                    <FontAwesome6 name="bell-slash" size={18} color="#FF6B6B" />
                  </View>
                  <View>
                    <Text className="text-sm font-medium text-white">全局免打扰</Text>
                    <Text className="text-xs text-[#9AA7C7]">开启后在免打扰时段不自动回复</Text>
                  </View>
                </View>
                <Switch
                  value={globalEnabled}
                  onValueChange={setGlobalEnabled}
                  trackColor={{ false: 'rgba(255, 255, 255, 0.1)', true: 'rgba(255, 107, 107, 0.4)' }}
                  thumbColor={globalEnabled ? '#FF6B6B' : 'rgba(255, 255, 255, 0.3)'}
                />
              </View>
            </View>
          </View>

          {/* 工作日设置 */}
          <View className="mb-4">
            <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              <View className="flex-row items-center justify-between mb-4">
                <View className="flex-row items-center gap-2">
                  <FontAwesome6 name="briefcase" size={14} color="#7C5CFF" />
                  <Text className="text-sm font-medium text-white">工作日免打扰</Text>
                </View>
                <Switch
                  value={workdayEnabled}
                  onValueChange={setWorkdayEnabled}
                  trackColor={{ false: 'rgba(255, 255, 255, 0.1)', true: 'rgba(124, 92, 255, 0.4)' }}
                  thumbColor={workdayEnabled ? '#7C5CFF' : 'rgba(255, 255, 255, 0.3)'}
                />
              </View>
              {workdayEnabled && (
                <View className="flex-row items-center gap-3">
                  <View className="flex-1 px-3 py-2.5 rounded-xl items-center" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                    <Text className="text-sm text-white">{workdayStart}</Text>
                  </View>
                  <Text className="text-[#9AA7C7]">至</Text>
                  <View className="flex-1 px-3 py-2.5 rounded-xl items-center" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                    <Text className="text-sm text-white">{workdayEnd}</Text>
                  </View>
                </View>
              )}
            </View>
          </View>

          {/* 周末设置 */}
          <View className="mb-4">
            <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              <View className="flex-row items-center justify-between mb-4">
                <View className="flex-row items-center gap-2">
                  <FontAwesome6 name="calendar-week" size={14} color="#69E7FF" />
                  <Text className="text-sm font-medium text-white">周末免打扰</Text>
                </View>
                <Switch
                  value={weekendEnabled}
                  onValueChange={setWeekendEnabled}
                  trackColor={{ false: 'rgba(255, 255, 255, 0.1)', true: 'rgba(105, 231, 255, 0.4)' }}
                  thumbColor={weekendEnabled ? '#69E7FF' : 'rgba(255, 255, 255, 0.3)'}
                />
              </View>
              {weekendEnabled && (
                <View className="flex-row items-center gap-3">
                  <View className="flex-1 px-3 py-2.5 rounded-xl items-center" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                    <Text className="text-sm text-white">{weekendStart}</Text>
                  </View>
                  <Text className="text-[#9AA7C7]">至</Text>
                  <View className="flex-1 px-3 py-2.5 rounded-xl items-center" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                    <Text className="text-sm text-white">{weekendEnd}</Text>
                  </View>
                </View>
              )}
            </View>
          </View>

          {/* 例外联系人 */}
          <View className="mb-6">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-sm font-medium text-[#9AA7C7]">例外联系人</Text>
              <TouchableOpacity className="flex-row items-center gap-1">
                <FontAwesome6 name="plus" size={12} color="#7C5CFF" />
                <Text className="text-xs text-[#7C5CFF]">添加</Text>
              </TouchableOpacity>
            </View>
            <View className="rounded-2xl overflow-hidden" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              {exceptions.map((item, index) => (
                <View
                  key={item.id}
                  className="flex-row items-center justify-between p-4"
                  style={{ borderBottomWidth: index < exceptions.length - 1 ? 1 : 0, borderBottomColor: 'rgba(255, 255, 255, 0.08)' }}
                >
                  <View className="flex-row items-center gap-3">
                    <View className="w-8 h-8 rounded-full items-center justify-center" style={{ backgroundColor: item.type === 'contact' ? 'rgba(124, 92, 255, 0.2)' : 'rgba(105, 231, 255, 0.2)' }}>
                      <FontAwesome6 name={item.type === 'contact' ? 'user' : 'users'} size={14} color={item.type === 'contact' ? '#7C5CFF' : '#69E7FF'} />
                    </View>
                    <Text className="text-sm text-white">{item.name}</Text>
                  </View>
                  <TouchableOpacity onPress={() => removeException(item.id)}>
                    <FontAwesome6 name="xmark" size={14} color="#9AA7C7" />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
            <Text className="text-xs text-[#9AA7C7] mt-2">以上联系人在免打扰时段仍可正常收到自动回复</Text>
          </View>
        </ScrollView>

        {/* 保存按钮 */}
        <View className="px-4 pb-6 pt-3" style={{ borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.08)' }}>
          <TouchableOpacity
            className="py-4 rounded-2xl items-center"
            style={{ backgroundColor: '#7C5CFF' }}
            onPress={handleSave}
          >
            <Text className="text-sm font-semibold text-white">保存设置</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Screen>
  );
}
