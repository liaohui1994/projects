import { View, Text, TouchableOpacity, ScrollView, Switch } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { useState } from 'react';
import { FontAwesome6 } from '@expo/vector-icons';

interface QuickAction {
  id: string;
  title: string;
  icon: string;
  color: string;
  route: string;
}

interface MessagePreview {
  id: string;
  contact: string;
  time: string;
  content: string;
  status: 'success' | 'failed';
}

export default function HomeScreen() {
  const router = useSafeRouter();
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(true);

  const quickActions: QuickAction[] = [
    { id: '1', title: '规则管理', icon: 'list-check', color: '#7C5CFF', route: 'rules' },
    { id: '2', title: '模板中心', icon: 'comment-dots', color: '#69E7FF', route: 'templates' },
    { id: '3', title: '话术组', icon: 'comments', color: '#62FAD3', route: 'script-groups' },
    { id: '4', title: '账号管理', icon: 'users', color: '#FFB84D', route: 'accounts' },
  ];

  const recentMessages: MessagePreview[] = [
    { id: '1', contact: '张经理', time: '刚刚', content: '请问产品报价是多少？', status: 'success' },
    { id: '2', contact: '李女士', time: '5分钟前', content: '你们的售后服务怎么样？', status: 'success' },
    { id: '3', contact: '王老板', time: '10分钟前', content: '可以上门安装吗？', status: 'failed' },
    { id: '4', contact: '赵先生', time: '30分钟前', content: '有没有优惠活动？', status: 'success' },
  ];

  const stats = [
    { label: '今日自动回复', value: '1,284', icon: 'comment', color: '#7C5CFF' },
    { label: '触发成功率', value: '94.2%', icon: 'check-circle', color: '#62FAD3' },
    { label: '在线账号', value: '5', icon: 'plug', color: '#69E7FF' },
  ];

  return (
    <Screen>
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* 连接状态指示器 */}
        <View className="flex-row items-center justify-between px-4 py-3">
          <View className="flex-row items-center gap-2">
            <View className="w-2.5 h-2.5 rounded-full bg-[#62FAD3]" style={{ shadowColor: '#62FAD3', shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.5, shadowRadius: 6 }} />
            <Text className="text-sm text-[#62FAD3]">企业微信已连接</Text>
          </View>
          <Text className="text-xs text-[#9AA7C7]">5个账号在线</Text>
        </View>

        {/* 自动回复总开关 */}
        <View className="mx-4 my-3 p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center gap-3">
              <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: 'rgba(124, 92, 255, 0.2)' }}>
                <FontAwesome6 name="wand-magic-sparkles" size={18} color="#7C5CFF" />
              </View>
              <View>
                <Text className="text-base font-semibold text-white">自动回复</Text>
                <Text className="text-xs text-[#9AA7C7]">{autoReplyEnabled ? '已开启' : '已关闭'}</Text>
              </View>
            </View>
            <Switch
              value={autoReplyEnabled}
              onValueChange={setAutoReplyEnabled}
              trackColor={{ false: 'rgba(255, 255, 255, 0.1)', true: 'rgba(124, 92, 255, 0.4)' }}
              thumbColor={autoReplyEnabled ? '#7C5CFF' : 'rgba(255, 255, 255, 0.3)'}
            />
          </View>
        </View>

        {/* 核心数据概览 */}
        <View className="flex-row px-4 gap-3 mb-4">
          {stats.map((stat) => (
            <TouchableOpacity
              key={stat.label}
              className="flex-1 p-3 rounded-2xl items-center"
              style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
            >
              <View className="w-8 h-8 rounded-lg items-center justify-center mb-2" style={{ backgroundColor: `${stat.color}20` }}>
                <FontAwesome6 name={stat.icon as any} size={14} color={stat.color} />
              </View>
              <Text className="text-lg font-bold text-white">{stat.value}</Text>
              <Text className="text-xs text-[#9AA7C7] mt-1">{stat.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* 快捷入口 */}
        <View className="px-4 mb-4">
          <Text className="text-base font-semibold text-white mb-3">快捷入口</Text>
          <View className="flex-row flex-wrap gap-3">
            {quickActions.map((action) => (
              <TouchableOpacity
                key={action.id}
                className="w-[47%] p-4 rounded-2xl flex-row items-center gap-3"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
                onPress={() => router.push(`/${action.route}`)}
              >
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${action.color}20` }}>
                  <FontAwesome6 name={action.icon as any} size={18} color={action.color} />
                </View>
                <Text className="text-sm font-medium text-white">{action.title}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 最近消息 */}
        <View className="px-4 pb-6">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-base font-semibold text-white">最近消息</Text>
            <TouchableOpacity onPress={() => router.push('/messages')}>
              <Text className="text-xs text-[#7C5CFF]">查看全部</Text>
            </TouchableOpacity>
          </View>
          <View className="gap-3">
            {recentMessages.map((msg) => (
              <View
                key={msg.id}
                className="p-4 rounded-2xl"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
              >
                <View className="flex-row items-center justify-between mb-2">
                  <View className="flex-row items-center gap-2">
                    <View className="w-8 h-8 rounded-full items-center justify-center" style={{ backgroundColor: 'rgba(124, 92, 255, 0.2)' }}>
                      <Text className="text-xs font-semibold text-[#7C5CFF]">{msg.contact[0]}</Text>
                    </View>
                    <Text className="text-sm font-medium text-white">{msg.contact}</Text>
                  </View>
                  <View className="flex-row items-center gap-2">
                    <Text className="text-xs text-[#9AA7C7]">{msg.time}</Text>
                    <View className="w-6 h-6 rounded-full items-center justify-center" style={{ backgroundColor: msg.status === 'success' ? 'rgba(98, 250, 211, 0.2)' : 'rgba(255, 107, 107, 0.2)' }}>
                      <FontAwesome6 name={msg.status === 'success' ? 'check' : 'xmark'} size={10} color={msg.status === 'success' ? '#62FAD3' : '#FF6B6B'} />
                    </View>
                  </View>
                </View>
                <Text className="text-xs text-[#9AA7C7]" numberOfLines={1}>{msg.content}</Text>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}
