import { View, Text, TouchableOpacity, ScrollView, Modal } from 'react-native';
import { Screen } from '@/components/Screen';
import { useSafeRouter } from '@/hooks/useSafeRouter';
import { useState } from 'react';
import { FontAwesome6 } from '@expo/vector-icons';

interface Template {
  id: string;
  name: string;
  content: string;
  category: string;
  tags: string[];
}

const templatesByCategory: Record<string, Template[]> = {
  faq: [
    { id: '1', name: '产品价格咨询', content: '您好，感谢您的咨询！\n\n我们产品的价格根据配置不同有所差异：\n• 基础版：XXX元/年\n• 专业版：XXX元/年\n• 企业版：XXX元/年\n\n请问您具体是哪种需求呢？我可以为您推荐最适合的方案~', category: 'faq', tags: ['私聊', '价格'] },
    { id: '2', name: '售后保修政策', content: '您好，关于售后保障：\n\n• 7天无理由退换\n• 1年内免费维修\n• 7×24小时客服支持\n• 专属售后服务群\n\n如有质量问题，请随时联系我们~', category: 'faq', tags: ['私聊', '售后'] },
    { id: '3', name: '发货时间查询', content: '您好，订单支付成功后：\n\n• 工作日16:00前下单：当日发货\n• 工作日16:00后下单：次日发货\n• 周末订单：周一统一发货\n\n快递一般为顺丰/京东，预计2-3天送达~', category: 'faq', tags: ['私聊', '物流'] },
  ],
  welcome: [
    { id: '4', name: '标准欢迎语', content: '您好，欢迎致电【公司名称】！\n\n我是您的专属客服，有任何问题随时为您解答~ ', category: 'welcome', tags: ['私聊', '首响'] },
    { id: '5', name: '热情欢迎语', content: '嗨~ 感谢您的到来！\n\n我是小助手，很高兴为您服务！\n\n请告诉我您的需求，我会全力帮您解决~ ', category: 'welcome', tags: ['私聊', '首响'] },
  ],
  worktime: [
    { id: '6', name: '工作时间回复', content: '您好，现在是服务时间（周一至周五 9:00-18:00）。\n\n请描述您的问题，我会尽快为您解答~', category: 'worktime', tags: ['私聊', '工作时间'] },
    { id: '7', name: '午休时间回复', content: '您好~ 现在是午休时间（12:00-14:00）。\n\n客服小哥哥/小姐姐正在用餐，稍后为您服务！\n\n紧急问题可拨打热线：XXX-XXXX-XXXX', category: 'worktime', tags: ['私聊', '午休'] },
  ],
  holiday: [
    { id: '8', name: '节假日自动回复', content: '亲爱的用户朋友们：\n\n节假日期间，我们的客服团队放假休息，将于假期结束后第一个工作日统一回复您的问题。\n\n给您带来不便，敬请谅解！\n\n祝您假期愉快~ ', category: 'holiday', tags: ['私聊', '节假日'] },
  ],
};

const categoryTabs = [
  { key: 'faq', label: '常见问题', icon: 'question-circle' },
  { key: 'welcome', label: '欢迎语', icon: 'hand-wave' },
  { key: 'worktime', label: '工作时间', icon: 'clock' },
  { key: 'holiday', label: '节假日', icon: 'calendar' },
];

export default function TemplatesScreen() {
  const router = useSafeRouter();
  const [activeTab, setActiveTab] = useState('faq');
  const [previewModalVisible, setPreviewModalVisible] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null);

  const templates = templatesByCategory[activeTab] || [];

  const openPreview = (template: Template) => {
    setSelectedTemplate(template);
    setPreviewModalVisible(true);
  };

  return (
    <Screen>
      <View className="flex-1">
        {/* 顶部 */}
        <View className="px-4 pt-2 pb-3">
          <Text className="text-xl font-bold text-white">模板中心</Text>
          <Text className="text-xs text-[#9AA7C7] mt-1">选择预设模板快速创建回复话术</Text>
        </View>

        {/* 分类 Tab */}
        <View className="mb-4">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="px-4 flex-row gap-2">
              {categoryTabs.map(tab => (
                <TouchableOpacity
                  key={tab.key}
                  className="px-4 py-2.5 rounded-xl items-center flex-row gap-2"
                  style={{ backgroundColor: activeTab === tab.key ? '#7C5CFF' : 'rgba(255, 255, 255, 0.08)' }}
                  onPress={() => setActiveTab(tab.key)}
                >
                  <FontAwesome6 name={tab.icon as any} size={14} color={activeTab === tab.key ? 'white' : '#9AA7C7'} />
                  <Text className={`text-sm font-medium ${activeTab === tab.key ? 'text-white' : 'text-[#9AA7C7]'}`}>
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        </View>

        {/* 模板列表 */}
        <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
          <View className="gap-3 pb-6">
            {templates.map(template => (
              <TouchableOpacity
                key={template.id}
                className="p-4 rounded-2xl"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }}
                onPress={() => openPreview(template)}
              >
                <View className="flex-row items-start justify-between mb-2">
                  <Text className="text-base font-semibold text-white flex-1">{template.name}</Text>
                  <FontAwesome6 name="chevron-right" size={14} color="#9AA7C7" />
                </View>
                <Text className="text-xs text-[#9AA7C7] mb-3" numberOfLines={2}>{template.content}</Text>
                <View className="flex-row gap-2">
                  {template.tags.map((tag, index) => (
                    <View
                      key={index}
                      className="px-2 py-1 rounded-md"
                      style={{ backgroundColor: 'rgba(105, 231, 255, 0.15)' }}
                    >
                      <Text className="text-xs text-[#69E7FF]">{tag}</Text>
                    </View>
                  ))}
                </View>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>

        {/* 预览弹窗 */}
        <Modal
          visible={previewModalVisible}
          transparent
          animationType="slide"
          onRequestClose={() => setPreviewModalVisible(false)}
        >
          <View className="flex-1 justify-end" style={{ backgroundColor: 'rgba(0, 0, 0, 0.6)' }}>
            <TouchableOpacity className="flex-1" onPress={() => setPreviewModalVisible(false)} />
            <View className="p-4 rounded-t-3xl" style={{ backgroundColor: '#0D1528', borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
              <View className="w-12 h-1 rounded-full bg-[rgba(255,255,255,0.2)] mx-auto mb-4" />
              {selectedTemplate && (
                <>
                  <Text className="text-lg font-bold text-white mb-4">{selectedTemplate.name}</Text>
                  <View className="p-4 rounded-2xl mb-4" style={{ backgroundColor: 'rgba(255, 255, 255, 0.05)' }}>
                    <Text className="text-sm text-white leading-6">{selectedTemplate.content}</Text>
                  </View>
                  <View className="flex-row gap-3">
                    <TouchableOpacity
                      className="flex-1 py-3.5 rounded-xl items-center"
                      style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
                      onPress={() => {
                        setPreviewModalVisible(false);
                      }}
                    >
                      <Text className="text-sm font-medium text-white">复制模板</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      className="flex-1 py-3.5 rounded-xl items-center"
                      style={{ backgroundColor: '#7C5CFF' }}
                      onPress={() => {
                        setPreviewModalVisible(false);
                        router.push('/rule-edit', { id: '' });
                      }}
                    >
                      <Text className="text-sm font-semibold text-white">使用模板</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          </View>
        </Modal>
      </View>
    </Screen>
  );
}
