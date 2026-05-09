import { View, Text, TouchableOpacity, ScrollView, Alert } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { FontAwesome6 } from '@expo/vector-icons';
import { useState } from 'react';

interface Account {
  id: string;
  name: string;
  status: 'connected' | 'disconnected' | 'error';
  lastSync: string;
  messageCount: number;
  expanded: boolean;
  company?: string;
  department?: string;
  bindTime?: string;
}

const mockAccounts: Account[] = [
  { id: '1', name: '客服小王', status: 'connected', lastSync: '刚刚', messageCount: 1234, expanded: false, company: '创意科技企业', department: '客服部', bindTime: '2024-01-15' },
  { id: '2', name: '客服小李', status: 'connected', lastSync: '5分钟前', messageCount: 856, expanded: false, company: '创意科技企业', department: '客服部', bindTime: '2024-02-01' },
  { id: '3', name: '客服小张', status: 'disconnected', lastSync: '2小时前', messageCount: 0, expanded: false, company: '创意科技企业', department: '销售部', bindTime: '2024-02-10' },
  { id: '4', name: '售后支持', status: 'error', lastSync: '昨天', messageCount: 456, expanded: false, company: '创意科技企业', department: '售后部', bindTime: '2024-01-20' },
  { id: '5', name: '销售顾问', status: 'connected', lastSync: '刚刚', messageCount: 2341, expanded: false, company: '创意科技企业', department: '销售部', bindTime: '2024-01-10' },
];

export default function AccountsScreen() {
  const router = useSafeRouter();
  const [accounts, setAccounts] = useState<Account[]>(mockAccounts);

  const toggleExpand = (id: string) => {
    setAccounts(accounts.map(acc =>
      acc.id === id ? { ...acc, expanded: !acc.expanded } : acc
    ));
  };

  const syncAccount = (name: string) => {
    Alert.alert('同步成功', `${name} 已完成同步`);
  };

  const unbindAccount = (name: string) => {
    Alert.alert('确认解绑', `确定要解除绑定 ${name} 吗？`, [
      { text: '取消', style: 'cancel' },
      { text: '解绑', style: 'destructive', onPress: () => console.log('解绑确认') },
    ]);
  };

  const getStatusInfo = (status: Account['status']) => {
    switch (status) {
      case 'connected':
        return { color: '#62FAD3', text: '已连接', icon: 'link' };
      case 'disconnected':
        return { color: '#FFB84D', text: '未连接', icon: 'unlink' };
      case 'error':
        return { color: '#FF6B6B', text: '连接异常', icon: 'exclamation-circle' };
    }
  };

  return (
    <Screen>
      <View className="flex-1">
        {/* 顶部 */}
        <View className="px-4 pt-2 pb-3">
          <Text className="text-xl font-bold text-white">账号管理</Text>
          <Text className="text-xs text-[#9AA7C7] mt-1">管理已绑定的企业微信账号</Text>
        </View>

        {/* 账号列表 */}
        <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
          <View className="gap-3 pb-6">
            {accounts.map(account => {
              const statusInfo = getStatusInfo(account.status);
              return (
                <View
                  key={account.id}
                  className="rounded-2xl overflow-hidden"
                  style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
                >
                  <TouchableOpacity
                    className="p-4"
                    onPress={() => toggleExpand(account.id)}
                  >
                    <View className="flex-row items-center justify-between">
                      <View className="flex-row items-center gap-3 flex-1">
                        <View className="w-12 h-12 rounded-full items-center justify-center" style={{ backgroundColor: 'rgba(124, 92, 255, 0.2)' }}>
                          <Text className="text-lg font-bold text-[#7C5CFF]">{account.name[0]}</Text>
                        </View>
                        <View className="flex-1">
                          <Text className="text-base font-semibold text-white">{account.name}</Text>
                          <View className="flex-row items-center gap-2 mt-1">
                            <View className="flex-row items-center gap-1">
                              <View className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: statusInfo.color }} />
                              <Text className="text-xs" style={{ color: statusInfo.color }}>{statusInfo.text}</Text>
                            </View>
                            <Text className="text-xs text-[#9AA7C7]">·</Text>
                            <Text className="text-xs text-[#9AA7C7]">最后同步 {account.lastSync}</Text>
                          </View>
                        </View>
                      </View>
                      <FontAwesome6
                        name={account.expanded ? 'chevron-up' : 'chevron-down'}
                        size={14}
                        color="#9AA7C7"
                      />
                    </View>
                  </TouchableOpacity>

                  {account.expanded && (
                    <View className="px-4 pb-4" style={{ borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.08)' }}>
                      <View className="pt-3 gap-2">
                        {account.company && (
                          <View className="flex-row items-center gap-2">
                            <Text className="text-xs text-[#9AA7C7] w-16">企业名称</Text>
                            <Text className="text-xs text-white">{account.company}</Text>
                          </View>
                        )}
                        {account.department && (
                          <View className="flex-row items-center gap-2">
                            <Text className="text-xs text-[#9AA7C7] w-16">所属部门</Text>
                            <Text className="text-xs text-white">{account.department}</Text>
                          </View>
                        )}
                        <View className="flex-row items-center gap-2">
                          <Text className="text-xs text-[#9AA7C7] w-16">今日接收</Text>
                          <Text className="text-xs text-white">{account.messageCount} 条消息</Text>
                        </View>
                        {account.bindTime && (
                          <View className="flex-row items-center gap-2">
                            <Text className="text-xs text-[#9AA7C7] w-16">绑定时间</Text>
                            <Text className="text-xs text-white">{account.bindTime}</Text>
                          </View>
                        )}
                      </View>

                      <View className="flex-row gap-2 mt-4">
                        <TouchableOpacity
                          className="flex-1 py-2.5 rounded-xl items-center"
                          style={{ backgroundColor: 'rgba(124, 92, 255, 0.2)' }}
                          onPress={() => syncAccount(account.name)}
                        >
                          <View className="flex-row items-center gap-2">
                            <FontAwesome6 name="arrows-rotate" size={12} color="#7C5CFF" />
                            <Text className="text-xs font-medium text-[#7C5CFF]">立即同步</Text>
                          </View>
                        </TouchableOpacity>
                        <TouchableOpacity
                          className="flex-1 py-2.5 rounded-xl items-center"
                          style={{ backgroundColor: 'rgba(255, 107, 107, 0.15)' }}
                          onPress={() => unbindAccount(account.name)}
                        >
                          <View className="flex-row items-center gap-2">
                            <FontAwesome6 name="link-slash" size={12} color="#FF6B6B" />
                            <Text className="text-xs font-medium text-[#FF6B6B]">解除绑定</Text>
                          </View>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        </ScrollView>

        {/* 添加账号按钮 */}
        <View className="px-4 pb-6">
          <TouchableOpacity
            className="py-4 rounded-2xl items-center flex-row justify-center gap-2"
            style={{ backgroundColor: '#7C5CFF' }}
          >
            <FontAwesome6 name="qrcode" size={16} color="white" />
            <Text className="text-sm font-semibold text-white">扫码绑定新账号</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Screen>
  );
}
