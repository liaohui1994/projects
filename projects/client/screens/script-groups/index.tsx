import { View, Text, TouchableOpacity, ScrollView, Modal, TextInput, Alert } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { useState } from 'react';
import { FontAwesome6 } from '@expo/vector-icons';

interface ScriptGroup {
  id: string;
  name: string;
  scriptCount: number;
  ruleCount: number;
  status: 'active' | 'disabled';
  expanded: boolean;
  scripts: { id: string; title: string; preview: string }[];
}

const mockGroups: ScriptGroup[] = [
  {
    id: '1',
    name: '售前咨询组',
    scriptCount: 12,
    ruleCount: 3,
    status: 'active',
    expanded: false,
    scripts: [
      { id: 's1', title: '产品价格回复', preview: '您好，感谢您的咨询！我们的产品价格根据配置...' },
      { id: 's2', title: '优惠活动介绍', preview: '现在正在做活动，全场8折起...' },
      { id: 's3', title: '产品规格说明', preview: '产品支持以下规格...' },
    ],
  },
  {
    id: '2',
    name: '售后支持组',
    scriptCount: 8,
    ruleCount: 2,
    status: 'active',
    expanded: false,
    scripts: [
      { id: 's4', title: '退货流程说明', preview: '退货流程如下：1. 联系客服...' },
      { id: 's5', title: '维修申请指引', preview: '维修申请步骤：1. 在App提交申请...' },
    ],
  },
  {
    id: '3',
    name: '活动推广组',
    scriptCount: 5,
    ruleCount: 1,
    status: 'active',
    expanded: false,
    scripts: [
      { id: 's6', title: '节日祝福+活动', preview: '佳节将至，为您送上专属优惠...' },
    ],
  },
  {
    id: '4',
    name: 'VIP专属组',
    scriptCount: 6,
    ruleCount: 1,
    status: 'active',
    expanded: false,
    scripts: [
      { id: 's7', title: 'VIP尊享礼遇', preview: '尊敬的VIP客户，专属权益如下...' },
    ],
  },
  {
    id: '5',
    name: '客服培训组',
    scriptCount: 15,
    ruleCount: 0,
    status: 'disabled',
    expanded: false,
    scripts: [],
  },
];

export default function ScriptGroupsScreen() {
  const router = useSafeRouter();
  const [groups, setGroups] = useState<ScriptGroup[]>(mockGroups);
  const [searchText, setSearchText] = useState('');
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');

  const toggleExpand = (id: string) => {
    setGroups(groups.map(group =>
      group.id === id ? { ...group, expanded: !group.expanded } : group
    ));
  };

  const addGroup = () => {
    if (!newGroupName.trim()) {
      Alert.alert('提示', '请输入分组名称');
      return;
    }
    const newGroup: ScriptGroup = {
      id: String(Date.now()),
      name: newGroupName,
      scriptCount: 0,
      ruleCount: 0,
      status: 'active',
      expanded: false,
      scripts: [],
    };
    setGroups([newGroup, ...groups]);
    setNewGroupName('');
    setAddModalVisible(false);
  };

  const deleteGroup = (name: string) => {
    Alert.alert('确认删除', `确定要删除分组"${name}"吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => setGroups(groups.filter(g => g.name !== name))
      },
    ]);
  };

  const filteredGroups = groups.filter(g =>
    g.name.toLowerCase().includes(searchText.toLowerCase()) ||
    g.scripts.some(s => s.title.toLowerCase().includes(searchText.toLowerCase()))
  );

  return (
    <Screen>
      <View className="flex-1">
        {/* 顶部 */}
        <View className="px-4 pt-2 pb-3">
          <Text className="text-xl font-bold text-white">话术组管理</Text>
        </View>

        {/* 搜索框 */}
        <View className="px-4 mb-3">
          <View className="flex-row items-center gap-2 px-4 py-3 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
            <FontAwesome6 name="magnifying-glass" size={16} color="#9AA7C7" />
            <TextInput
              className="flex-1 text-sm text-white"
              placeholder="搜索分组或话术"
              placeholderTextColor="#9AA7C7"
              value={searchText}
              onChangeText={setSearchText}
            />
          </View>
        </View>

        {/* 分组列表 */}
        <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
          <View className="gap-3 pb-6">
            {filteredGroups.map(group => (
              <View
                key={group.id}
                className="rounded-2xl overflow-hidden"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
              >
                <TouchableOpacity
                  className="p-4"
                  onPress={() => toggleExpand(group.id)}
                >
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1">
                      <View className="flex-row items-center gap-2">
                        <Text className="text-base font-semibold text-white">{group.name}</Text>
                        {group.status === 'disabled' && (
                          <View className="px-2 py-0.5 rounded-md" style={{ backgroundColor: 'rgba(255, 107, 107, 0.15)' }}>
                            <Text className="text-xs text-[#FF6B6B]">已禁用</Text>
                          </View>
                        )}
                      </View>
                      <View className="flex-row items-center gap-3 mt-1">
                        <Text className="text-xs text-[#9AA7C7]">{group.scriptCount} 条话术</Text>
                        <Text className="text-xs text-[#9AA7C7]">·</Text>
                        <Text className="text-xs text-[#9AA7C7]">{group.ruleCount} 条规则</Text>
                      </View>
                    </View>
                    <View className="flex-row items-center gap-2">
                      <TouchableOpacity
                        className="w-8 h-8 rounded-lg items-center justify-center"
                        style={{ backgroundColor: 'rgba(255, 107, 107, 0.15)' }}
                        onPress={() => deleteGroup(group.name)}
                      >
                        <FontAwesome6 name="trash" size={12} color="#FF6B6B" />
                      </TouchableOpacity>
                      <FontAwesome6
                        name={group.expanded ? 'chevron-up' : 'chevron-down'}
                        size={14}
                        color="#9AA7C7"
                      />
                    </View>
                  </View>
                </TouchableOpacity>

                {group.expanded && group.scripts.length > 0 && (
                  <View className="px-4 pb-4" style={{ borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.08)' }}>
                    <View className="pt-3 gap-2">
                      {group.scripts.map(script => (
                        <TouchableOpacity
                          key={script.id}
                          className="p-3 rounded-xl"
                          style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}
                        >
                          <Text className="text-sm font-medium text-white mb-1">{script.title}</Text>
                          <Text className="text-xs text-[#9AA7C7]" numberOfLines={2}>{script.preview}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                )}
              </View>
            ))}
          </View>
        </ScrollView>

        {/* 新建分组按钮 */}
        <View className="px-4 pb-6">
          <TouchableOpacity
            className="py-4 rounded-2xl items-center flex-row justify-center gap-2"
            style={{ backgroundColor: '#7C5CFF' }}
            onPress={() => setAddModalVisible(true)}
          >
            <FontAwesome6 name="folder-plus" size={16} color="white" />
            <Text className="text-sm font-semibold text-white">新建分组</Text>
          </TouchableOpacity>
        </View>

        {/* 新建分组弹窗 */}
        <Modal
          visible={addModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setAddModalVisible(false)}
        >
          <View className="flex-1 justify-center items-center px-6" style={{ backgroundColor: 'rgba(0, 0, 0, 0.6)' }}>
            <View className="w-full p-5 rounded-2xl" style={{ backgroundColor: '#0D1528' }}>
              <Text className="text-lg font-semibold text-white mb-4">新建分组</Text>
              <View className="px-4 py-3 rounded-xl mb-4" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                <TextInput
                  className="text-sm text-white"
                  placeholder="输入分组名称"
                  placeholderTextColor="#9AA7C7"
                  value={newGroupName}
                  onChangeText={setNewGroupName}
                />
              </View>
              <View className="flex-row gap-3">
                <TouchableOpacity
                  className="flex-1 py-3.5 rounded-xl items-center"
                  style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
                  onPress={() => setAddModalVisible(false)}
                >
                  <Text className="text-sm font-medium text-white">取消</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className="flex-1 py-3.5 rounded-xl items-center"
                  style={{ backgroundColor: '#7C5CFF' }}
                  onPress={addGroup}
                >
                  <Text className="text-sm font-semibold text-white">创建</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </Screen>
  );
}
