import { View, Text, TouchableOpacity, ScrollView, Switch, TextInput, Alert } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { useState } from 'react';
import { FontAwesome6 } from '@expo/vector-icons';

interface Rule {
  id: string;
  name: string;
  trigger: string;
  scriptGroup: string;
  enabled: boolean;
  triggerCount: number;
}

const mockRules: Rule[] = [
  { id: '1', name: '产品咨询回复', trigger: '关键词：价格/报价/多少钱', scriptGroup: '售前咨询组', enabled: true, triggerCount: 156 },
  { id: '2', name: '工作时间欢迎语', trigger: '时间：工作日9:00-18:00', scriptGroup: '欢迎语组', enabled: true, triggerCount: 89 },
  { id: '3', name: '售后问题解答', trigger: '关键词：售后/维修/退货', scriptGroup: '售后支持组', enabled: true, triggerCount: 234 },
  { id: '4', name: 'VIP客户专属', trigger: '联系人：VIP白名单', scriptGroup: 'VIP专属组', enabled: true, triggerCount: 12 },
  { id: '5', name: '节假日自动回复', trigger: '时间：节假日全天', scriptGroup: '节假日组', enabled: false, triggerCount: 0 },
];

export default function RulesScreen() {
  const router = useSafeRouter();
  const [searchText, setSearchText] = useState('');
  const [filter, setFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [rules, setRules] = useState<Rule[]>(mockRules);

  const filteredRules = rules.filter(rule => {
    const matchesSearch = rule.name.toLowerCase().includes(searchText.toLowerCase());
    if (filter === 'enabled') return matchesSearch && rule.enabled;
    if (filter === 'disabled') return matchesSearch && !rule.enabled;
    return matchesSearch;
  });

  const toggleRule = (id: string) => {
    setRules(rules.map(rule =>
      rule.id === id ? { ...rule, enabled: !rule.enabled } : rule
    ));
  };

  const deleteRule = (id: string) => {
    Alert.alert('确认删除', '确定要删除这条规则吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => setRules(rules.filter(rule => rule.id !== id))
      },
    ]);
  };

  return (
    <Screen>
      <View className="flex-1">
        {/* 顶部标题 */}
        <View className="px-4 pt-2 pb-3">
          <Text className="text-xl font-bold text-white">自动回复规则</Text>
        </View>

        {/* 搜索框 */}
        <View className="px-4 mb-3">
          <View className="flex-row items-center gap-2 px-4 py-3 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
            <FontAwesome6 name="magnifying-glass" size={16} color="#9AA7C7" />
            <TextInput
              className="flex-1 text-sm text-white"
              placeholder="搜索规则名称"
              placeholderTextColor="#9AA7C7"
              value={searchText}
              onChangeText={setSearchText}
            />
          </View>
        </View>

        {/* 筛选标签 */}
        <View className="px-4 mb-4">
          <View className="flex-row gap-2">
            {[
              { key: 'all', label: '全部' },
              { key: 'enabled', label: '已启用' },
              { key: 'disabled', label: '已禁用' },
            ].map(tab => (
              <TouchableOpacity
                key={tab.key}
                className="px-4 py-2 rounded-full"
                style={{
                  backgroundColor: filter === tab.key ? '#7C5CFF' : 'rgba(255, 255, 255, 0.08)',
                }}
                onPress={() => setFilter(tab.key as any)}
              >
                <Text className={`text-xs font-medium ${filter === tab.key ? 'text-white' : 'text-[#9AA7C7]'}`}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 规则列表 */}
        <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
          <View className="gap-3 pb-24">
            {filteredRules.map(rule => (
              <View
                key={rule.id}
                className="p-4 rounded-2xl"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
              >
                <View className="flex-row items-start justify-between mb-3">
                  <View className="flex-1">
                    <Text className="text-base font-semibold text-white mb-1">{rule.name}</Text>
                    <Text className="text-xs text-[#9AA7C7]" numberOfLines={1}>{rule.trigger}</Text>
                  </View>
                  <Switch
                    value={rule.enabled}
                    onValueChange={() => toggleRule(rule.id)}
                    trackColor={{ false: 'rgba(255, 255, 255, 0.1)', true: 'rgba(124, 92, 255, 0.4)' }}
                    thumbColor={rule.enabled ? '#7C5CFF' : 'rgba(255, 255, 255, 0.3)'}
                  />
                </View>
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2">
                    <View className="px-2 py-1 rounded-md" style={{ backgroundColor: 'rgba(105, 231, 255, 0.15)' }}>
                      <Text className="text-xs text-[#69E7FF]">{rule.scriptGroup}</Text>
                    </View>
                  </View>
                  <View className="flex-row items-center gap-3">
                    <Text className="text-xs text-[#9AA7C7]">今日触发 {rule.triggerCount} 次</Text>
                    <TouchableOpacity
                      className="w-8 h-8 rounded-lg items-center justify-center"
                      style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
                      onPress={() => router.push('/rule-edit', { id: rule.id })}
                    >
                      <FontAwesome6 name="pen" size={12} color="#9AA7C7" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      className="w-8 h-8 rounded-lg items-center justify-center"
                      style={{ backgroundColor: 'rgba(255, 107, 107, 0.15)' }}
                      onPress={() => deleteRule(rule.id)}
                    >
                      <FontAwesome6 name="trash" size={12} color="#FF6B6B" />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>

        {/* 新建规则按钮 */}
        <TouchableOpacity
          className="absolute bottom-6 right-6 w-14 h-14 rounded-full items-center justify-center"
          style={{ backgroundColor: '#7C5CFF', shadowColor: '#7C5CFF', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.4, shadowRadius: 8 }}
          onPress={() => router.push('/rule-edit', { id: '' })}
        >
          <FontAwesome6 name="plus" size={24} color="white" />
        </TouchableOpacity>
      </View>
    </Screen>
  );
}
