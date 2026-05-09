import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { FontAwesome6 } from '@expo/vector-icons';

interface StatCard {
  label: string;
  value: string;
  change?: string;
  positive?: boolean;
}

const statCards: StatCard[] = [
  { label: '总触发次数', value: '12,847', change: '+12.5%', positive: true },
  { label: '平均成功率', value: '94.2%', change: '+2.3%', positive: true },
  { label: '平均响应时长', value: '1.8s', change: '-0.3s', positive: true },
];

const weeklyData = [
  { day: '周一', value: 820 },
  { day: '周二', value: 1250 },
  { day: '周三', value: 980 },
  { day: '周四', value: 1560 },
  { day: '周五', value: 1420 },
  { day: '周六', value: 680 },
  { day: '周日', value: 520 },
];

const hotKeywords = [
  { word: '价格', count: 2340 },
  { word: '优惠', count: 1890 },
  { word: '售后', count: 1560 },
  { word: '发货', count: 1230 },
  { word: '退款', count: 980 },
  { word: '安装', count: 870 },
  { word: '维修', count: 760 },
  { word: '发票', count: 650 },
];

const topRules = [
  { name: '产品咨询回复', triggers: 4230, rate: 96.5 },
  { name: '工作时间欢迎语', triggers: 2150, rate: 98.2 },
  { name: '售后问题解答', triggers: 1890, rate: 94.1 },
  { name: 'VIP客户专属', triggers: 420, rate: 99.5 },
  { name: '节假日回复', triggers: 180, rate: 100 },
];

export default function StatisticsScreen() {
  const router = useSafeRouter();
  const maxValue = Math.max(...weeklyData.map(d => d.value));

  return (
    <Screen>
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* 顶部标题 */}
        <View className="px-4 pt-2 pb-4">
          <Text className="text-xl font-bold text-white">数据统计</Text>
        </View>

        {/* 时间范围选择 */}
        <View className="px-4 mb-4">
          <View className="flex-row gap-2">
            {['今日', '本周', '本月'].map((period, index) => (
              <TouchableOpacity
                key={period}
                className="px-4 py-2 rounded-full"
                style={{ backgroundColor: index === 1 ? '#7C5CFF' : 'rgba(255, 255, 255, 0.08)' }}
              >
                <Text className={`text-xs font-medium ${index === 1 ? 'text-white' : 'text-[#9AA7C7]'}`}>
                  {period}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 数据概览卡片 */}
        <View className="px-4 mb-4">
          <View className="flex-row gap-3">
            {statCards.map((stat) => (
              <View
                key={stat.label}
                className="flex-1 p-3 rounded-2xl"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
              >
                <Text className="text-lg font-bold text-white">{stat.value}</Text>
                <Text className="text-xs text-[#9AA7C7] mt-1">{stat.label}</Text>
                {stat.change && (
                  <View className="flex-row items-center gap-1 mt-1">
                    <FontAwesome6 name={stat.positive ? 'arrow-up' : 'arrow-down'} size={8} color={stat.positive ? '#62FAD3' : '#FF6B6B'} />
                    <Text className="text-xs" style={{ color: stat.positive ? '#62FAD3' : '#FF6B6B' }}>{stat.change}</Text>
                  </View>
                )}
              </View>
            ))}
          </View>
        </View>

        {/* 趋势图表 */}
        <View className="px-4 mb-4">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-base font-semibold text-white">7日趋势</Text>
            <TouchableOpacity className="flex-row items-center gap-1">
              <Text className="text-xs text-[#7C5CFF]">30日</Text>
              <FontAwesome6 name="chevron-right" size={10} color="#7C5CFF" />
            </TouchableOpacity>
          </View>
          <View className="p-4 rounded-2xl" style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}>
            <View className="flex-row items-end justify-between h-32 gap-2">
              {weeklyData.map((item, index) => (
                <View key={item.day} className="flex-1 items-center gap-1">
                  <View
                    className="w-full rounded-t-lg"
                    style={{
                      height: `${(item.value / maxValue) * 100}%`,
                      backgroundColor: index === weeklyData.length - 1 ? '#7C5CFF' : 'rgba(124, 92, 255, 0.3)',
                    }}
                  />
                  <Text className="text-xs text-[#9AA7C7]">{item.day}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>

        {/* 热门触发词 */}
        <View className="px-4 mb-4">
          <Text className="text-base font-semibold text-white mb-3">热门触发词</Text>
          <View className="flex-row flex-wrap gap-2">
            {hotKeywords.map((item, index) => (
              <TouchableOpacity
                key={item.word}
                className="px-3 py-2 rounded-full"
                style={{
                  backgroundColor: index < 3 ? 'rgba(124, 92, 255, 0.2)' : 'rgba(255, 255, 255, 0.06)',
                  borderWidth: 1,
                  borderColor: index < 3 ? 'rgba(124, 92, 255, 0.3)' : 'rgba(255, 255, 255, 0.08)',
                }}
              >
                <Text className={`text-xs ${index < 3 ? 'text-[#7C5CFF]' : 'text-[#9AA7C7]'}`}>
                  {item.word} {item.count}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 规则触发排行 */}
        <View className="px-4 pb-8">
          <Text className="text-base font-semibold text-white mb-3">规则触发排行</Text>
          <View className="gap-2">
            {topRules.map((rule, index) => (
              <TouchableOpacity
                key={rule.name}
                className="flex-row items-center p-3 rounded-xl"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
                onPress={() => router.push('/rule-edit', { id: String(index + 1) })}
              >
                <View className="w-6 h-6 rounded-full items-center justify-center mr-3" style={{ backgroundColor: index < 3 ? 'rgba(124, 92, 255, 0.3)' : 'rgba(255, 255, 255, 0.1)' }}>
                  <Text className={`text-xs font-bold ${index < 3 ? 'text-[#7C5CFF]' : 'text-[#9AA7C7]'}`}>{index + 1}</Text>
                </View>
                <View className="flex-1">
                  <Text className="text-sm font-medium text-white">{rule.name}</Text>
                  <View className="flex-row items-center gap-2 mt-1">
                    <Text className="text-xs text-[#9AA7C7]">触发 {rule.triggers} 次</Text>
                    <View className="w-16 h-1.5 rounded-full bg-[rgba(255,255,255,0.1)]">
                      <View className="h-full rounded-full bg-[#62FAD3]" style={{ width: `${rule.rate}%` }} />
                    </View>
                    <Text className="text-xs text-[#62FAD3]">{rule.rate}%</Text>
                  </View>
                </View>
                <FontAwesome6 name="chevron-right" size={14} color="#9AA7C7" />
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}
