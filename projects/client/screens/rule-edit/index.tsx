import { View, Text, TouchableOpacity, ScrollView, TextInput, Switch, Alert } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter, useSafeSearchParams } from '@/hooks/useSafeRouter';
import { useState } from 'react';
import { FontAwesome6 } from '@expo/vector-icons';

export default function RuleEditScreen() {
  const router = useSafeRouter();
  const { id } = useSafeSearchParams<{ id: string }>();
  const isEditing = !!id;

  const [ruleName, setRuleName] = useState(isEditing ? '产品咨询回复' : '');
  const [enabled, setEnabled] = useState(true);
  const [matchType, setMatchType] = useState<'keyword' | 'regex'>('keyword');
  const [keywords, setKeywords] = useState(['价格', '报价', '多少钱']);
  const [excludeWords, setExcludeWords] = useState(['退订', '取消']);
  const [timeRangeEnabled, setTimeRangeEnabled] = useState(false);
  const [timeStart, setTimeStart] = useState('09:00');
  const [timeEnd, setTimeEnd] = useState('18:00');
  const [priority, setPriority] = useState(50);
  const [dailyLimit, setDailyLimit] = useState(100);
  const [selectedScriptGroup, setSelectedScriptGroup] = useState('售前咨询组');

  const scriptGroups = ['售前咨询组', '售后支持组', '欢迎语组', 'VIP专属组', '节假日组'];

  const handleSave = () => {
    if (!ruleName.trim()) {
      Alert.alert('提示', '请输入规则名称');
      return;
    }
    Alert.alert('保存成功', '规则已保存', [
      { text: '确定', onPress: () => router.back() }
    ]);
  };

  const handleDelete = () => {
    Alert.alert('确认删除', '确定要删除这条规则吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => router.back()
      },
    ]);
  };

  return (
    <Screen>
      <View className="flex-1">
        {/* 顶部导航 */}
        <View className="flex-row items-center justify-between px-4 pt-2 pb-3">
          <TouchableOpacity className="w-10 h-10 rounded-full items-center justify-center" onPress={() => router.back()}>
            <FontAwesome6 name="arrow-left" size={18} color="white" />
          </TouchableOpacity>
          <Text className="text-base font-semibold text-white">{isEditing ? '编辑规则' : '新建规则'}</Text>
          {isEditing ? (
            <TouchableOpacity className="w-10 h-10 rounded-full items-center justify-center" onPress={handleDelete}>
              <FontAwesome6 name="trash" size={18} color="#FF6B6B" />
            </TouchableOpacity>
          ) : (
            <View className="w-10" />
          )}
        </View>

        <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
          {/* 基本信息 */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-[#9AA7C7] mb-2 ml-1">基本信息</Text>
            <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              <View className="flex-row items-center justify-between mb-4">
                <Text className="text-sm text-white">启用规则</Text>
                <Switch
                  value={enabled}
                  onValueChange={setEnabled}
                  trackColor={{ false: 'rgba(255, 255, 255, 0.1)', true: 'rgba(124, 92, 255, 0.4)' }}
                  thumbColor={enabled ? '#7C5CFF' : 'rgba(255, 255, 255, 0.3)'}
                />
              </View>
              <View>
                <Text className="text-xs text-[#9AA7C7] mb-2">规则名称</Text>
                <View className="px-4 py-3 rounded-xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                  <TextInput
                    className="text-sm text-white"
                    placeholder="输入规则名称"
                    placeholderTextColor="#9AA7C7"
                    value={ruleName}
                    onChangeText={setRuleName}
                  />
                </View>
              </View>
            </View>
          </View>

          {/* 触发条件 */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-[#9AA7C7] mb-2 ml-1">触发条件</Text>
            <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              {/* 匹配方式 */}
              <View className="mb-4">
                <Text className="text-xs text-[#9AA7C7] mb-2">匹配方式</Text>
                <View className="flex-row gap-2">
                  <TouchableOpacity
                    className="flex-1 py-2.5 rounded-xl items-center"
                    style={{ backgroundColor: matchType === 'keyword' ? '#7C5CFF' : 'rgba(255, 255, 255, 0.08)' }}
                    onPress={() => setMatchType('keyword')}
                  >
                    <Text className={`text-xs font-medium ${matchType === 'keyword' ? 'text-white' : 'text-[#9AA7C7]'}`}>关键词匹配</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    className="flex-1 py-2.5 rounded-xl items-center"
                    style={{ backgroundColor: matchType === 'regex' ? '#7C5CFF' : 'rgba(255, 255, 255, 0.08)' }}
                    onPress={() => setMatchType('regex')}
                  >
                    <Text className={`text-xs font-medium ${matchType === 'regex' ? 'text-white' : 'text-[#9AA7C7]'}`}>正则表达式</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* 关键词 */}
              <View className="mb-4">
                <Text className="text-xs text-[#9AA7C7] mb-2">触发关键词</Text>
                <View className="flex-row flex-wrap gap-2">
                  {keywords.map((word, index) => (
                    <TouchableOpacity
                      key={index}
                      className="px-3 py-1.5 rounded-full items-center flex-row gap-1.5"
                      style={{ backgroundColor: 'rgba(124, 92, 255, 0.2)' }}
                      onPress={() => setKeywords(keywords.filter((_, i) => i !== index))}
                    >
                      <Text className="text-xs text-[#7C5CFF]">{word}</Text>
                      <FontAwesome6 name="xmark" size={10} color="#7C5CFF" />
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    className="px-3 py-1.5 rounded-full"
                    style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
                    onPress={() => {
                      const newWord = prompt('请输入关键词');
                      if (newWord) setKeywords([...keywords, newWord]);
                    }}
                  >
                    <FontAwesome6 name="plus" size={12} color="#9AA7C7" />
                  </TouchableOpacity>
                </View>
              </View>

              {/* 排除词 */}
              <View className="mb-4">
                <Text className="text-xs text-[#9AA7C7] mb-2">排除词</Text>
                <View className="flex-row flex-wrap gap-2">
                  {excludeWords.map((word, index) => (
                    <TouchableOpacity
                      key={index}
                      className="px-3 py-1.5 rounded-full items-center flex-row gap-1.5"
                      style={{ backgroundColor: 'rgba(255, 107, 107, 0.15)' }}
                      onPress={() => setExcludeWords(excludeWords.filter((_, i) => i !== index))}
                    >
                      <Text className="text-xs text-[#FF6B6B]">{word}</Text>
                      <FontAwesome6 name="xmark" size={10} color="#FF6B6B" />
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    className="px-3 py-1.5 rounded-full"
                    style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
                    onPress={() => {
                      const newWord = prompt('请输入排除词');
                      if (newWord) setExcludeWords([...excludeWords, newWord]);
                    }}
                  >
                    <FontAwesome6 name="plus" size={12} color="#9AA7C7" />
                  </TouchableOpacity>
                </View>
              </View>

              {/* 时间范围 */}
              <View>
                <View className="flex-row items-center justify-between mb-2">
                  <Text className="text-xs text-[#9AA7C7]">时间范围限制</Text>
                  <Switch
                    value={timeRangeEnabled}
                    onValueChange={setTimeRangeEnabled}
                    trackColor={{ false: 'rgba(255, 255, 255, 0.1)', true: 'rgba(124, 92, 255, 0.4)' }}
                    thumbColor={timeRangeEnabled ? '#7C5CFF' : 'rgba(255, 255, 255, 0.3)'}
                  />
                </View>
                {timeRangeEnabled && (
                  <View className="flex-row items-center gap-2 mt-2">
                    <View className="flex-1 px-3 py-2.5 rounded-xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                      <Text className="text-sm text-white text-center">{timeStart}</Text>
                    </View>
                    <Text className="text-[#9AA7C7]">至</Text>
                    <View className="flex-1 px-3 py-2.5 rounded-xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                      <Text className="text-sm text-white text-center">{timeEnd}</Text>
                    </View>
                  </View>
                )}
              </View>
            </View>
          </View>

          {/* 回复设置 */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-[#9AA7C7] mb-2 ml-1">回复设置</Text>
            <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              <Text className="text-xs text-[#9AA7C7] mb-2">选择话术组</Text>
              <TouchableOpacity
                className="flex-row items-center justify-between px-4 py-3 rounded-xl"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}
              >
                <Text className="text-sm text-white">{selectedScriptGroup}</Text>
                <FontAwesome6 name="chevron-down" size={14} color="#9AA7C7" />
              </TouchableOpacity>
            </View>
          </View>

          {/* 高级设置 */}
          <View className="mb-6">
            <Text className="text-sm font-medium text-[#9AA7C7] mb-2 ml-1">高级设置</Text>
            <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
              <View className="mb-4">
                <View className="flex-row items-center justify-between mb-2">
                  <Text className="text-xs text-[#9AA7C7]">优先级</Text>
                  <Text className="text-xs text-[#7C5CFF]">{priority}</Text>
                </View>
                <View className="h-2 rounded-full bg-[rgba(255,255,255,0.1)]">
                  <View className="h-full rounded-full bg-[#7C5CFF]" style={{ width: `${priority}%` }} />
                </View>
              </View>
              <View>
                <View className="flex-row items-center justify-between mb-2">
                  <Text className="text-xs text-[#9AA7C7]">每日上限</Text>
                  <Text className="text-xs text-[#7C5CFF]">{dailyLimit} 条/天</Text>
                </View>
                <View className="h-2 rounded-full bg-[rgba(255,255,255,0.1)]">
                  <View className="h-full rounded-full bg-[#69E7FF]" style={{ width: `${dailyLimit}%` }} />
                </View>
              </View>
            </View>
          </View>
        </ScrollView>

        {/* 底部按钮 */}
        <View className="px-4 pb-6 pt-3 flex-row gap-3" style={{ borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.08)' }}>
          <TouchableOpacity
            className="flex-1 py-4 rounded-2xl items-center"
            style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
            onPress={() => router.back()}
          >
            <Text className="text-sm font-medium text-white">取消</Text>
          </TouchableOpacity>
          <TouchableOpacity
            className="flex-1 py-4 rounded-2xl items-center"
            style={{ backgroundColor: '#7C5CFF' }}
            onPress={handleSave}
          >
            <Text className="text-sm font-semibold text-white">保存规则</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Screen>
  );
}
