import { View, Text, TouchableOpacity, ScrollView, TextInput } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { useState } from 'react';
import { FontAwesome6 } from '@expo/vector-icons';

interface Message {
  id: string;
  type: 'auto' | 'manual';
  contact: string;
  time: string;
  rule: string;
  content: string;
  status: 'success' | 'failed';
  reason?: string;
}

const mockMessages: Message[] = [
  { id: '1', type: 'auto', contact: '张经理', time: '刚刚', rule: '产品咨询回复', content: '您好，感谢您的咨询！我们的产品价格根据配置不同有所差异...', status: 'success' },
  { id: '2', type: 'auto', contact: '李女士', time: '5分钟前', rule: '售后问题解答', content: '您好，关于售后保障：7天无理由退换，1年内免费维修...', status: 'success' },
  { id: '3', type: 'manual', contact: '王老板', time: '10分钟前', rule: '手动触发', content: '好的，我这边帮您查一下订单情况...', status: 'success' },
  { id: '4', type: 'auto', contact: '赵先生', time: '15分钟前', rule: '工作时间欢迎语', content: '您好，欢迎致电！我们现在正在服务中...', status: 'failed', reason: '用户设置了免打扰' },
  { id: '5', type: 'auto', contact: '钱总', time: '30分钟前', rule: 'VIP客户专属', content: '尊敬的VIP客户，专属权益如下...', status: 'success' },
  { id: '6', type: 'manual', contact: '孙女士', time: '1小时前', rule: '手动触发', content: '感谢您的反馈，我们会尽快处理...', status: 'success' },
  { id: '7', type: 'auto', contact: '周先生', time: '2小时前', rule: '节假日自动回复', content: '节假日期间，客服团队放假休息...', status: 'failed', reason: '非好友关系' },
  { id: '8', type: 'auto', contact: '吴小姐', time: '3小时前', rule: '产品咨询回复', content: '您好，欢迎咨询！我们产品有以下优势...', status: 'success' },
];

export default function MessagesScreen() {
  const router = useSafeRouter();
  const [searchText, setSearchText] = useState('');
  const [filter, setFilter] = useState<'all' | 'auto' | 'manual' | 'failed'>('all');

  const filteredMessages = mockMessages.filter(msg => {
    const matchesSearch = msg.contact.toLowerCase().includes(searchText.toLowerCase()) ||
      msg.content.toLowerCase().includes(searchText.toLowerCase());
    if (filter === 'auto') return matchesSearch && msg.type === 'auto';
    if (filter === 'manual') return matchesSearch && msg.type === 'manual';
    if (filter === 'failed') return matchesSearch && msg.status === 'failed';
    return matchesSearch;
  });

  return (
    <Screen>
      <View className="flex-1">
        {/* 顶部 */}
        <View className="px-4 pt-2 pb-3">
          <Text className="text-xl font-bold text-white">消息记录</Text>
        </View>

        {/* 搜索框 */}
        <View className="px-4 mb-3">
          <View className="flex-row items-center gap-2 px-4 py-3 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
            <FontAwesome6 name="magnifying-glass" size={16} color="#9AA7C7" />
            <TextInput
              className="flex-1 text-sm text-white"
              placeholder="搜索联系人或内容"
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
              { key: 'auto', label: '自动回复' },
              { key: 'manual', label: '手动触发' },
              { key: 'failed', label: '发送失败' },
            ].map(tab => (
              <TouchableOpacity
                key={tab.key}
                className="px-3 py-2 rounded-full"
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

        {/* 消息列表 */}
        <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
          <View className="gap-3 pb-6">
            {filteredMessages.map(msg => (
              <View
                key={msg.id}
                className="p-4 rounded-2xl"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
              >
                <View className="flex-row items-center justify-between mb-2">
                  <View className="flex-row items-center gap-2">
                    <View className="w-6 h-6 rounded-full items-center justify-center" style={{ backgroundColor: msg.type === 'auto' ? 'rgba(124, 92, 255, 0.2)' : 'rgba(105, 231, 255, 0.2)' }}>
                      <FontAwesome6 name={msg.type === 'auto' ? 'robot' : 'hand-pointer'} size={12} color={msg.type === 'auto' ? '#7C5CFF' : '#69E7FF'} />
                    </View>
                    <Text className="text-sm font-medium text-white">{msg.contact}</Text>
                    <Text className="text-xs text-[#9AA7C7]">{msg.time}</Text>
                  </View>
                  <View className="flex-row items-center gap-1">
                    <FontAwesome6
                      name={msg.status === 'success' ? 'check-circle' : 'exclamation-circle'}
                      size={12}
                      color={msg.status === 'success' ? '#62FAD3' : '#FF6B6B'}
                    />
                    <Text className={`text-xs ${msg.status === 'success' ? 'text-[#62FAD3]' : 'text-[#FF6B6B]'}`}>
                      {msg.status === 'success' ? '已送达' : '发送失败'}
                    </Text>
                  </View>
                </View>

                <View className="mb-2">
                  <Text className="text-xs text-[#7C5CFF] mb-1">触发规则：{msg.rule}</Text>
                  <Text className="text-xs text-[#9AA7C7] italic" numberOfLines={2}>&ldquo;{msg.content}&rdquo;</Text>
                </View>

                {msg.reason && (
                  <View className="px-2 py-1.5 rounded-lg" style={{ backgroundColor: 'rgba(255, 107, 107, 0.1)' }}>
                    <Text className="text-xs text-[#FF6B6B]">失败原因：{msg.reason}</Text>
                  </View>
                )}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    </Screen>
  );
}
