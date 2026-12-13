import { Slot } from 'expo-router'

/**
 * 伙伴 Tab 仅承载单一对话主屏，直接透传 Slot，
 * 避免与外层 Tabs 的 detachInactiveScreens 叠加嵌套 Native Stack 造成切页帧差与灰边闪现。
 */
export default function AgentTabLayout() {
  return <Slot />
}
