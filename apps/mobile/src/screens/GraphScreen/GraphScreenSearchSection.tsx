import React, { useCallback, useEffect, useRef } from 'react'
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native'
import { GitMerge, Plus, Search, SlidersHorizontal, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  GRAPH_NODE_TYPE_LABEL_FALLBACKS,
  graphInventoryHasItems,
  graphNodeTypeColor,
  type GraphInventoryNode,
  type GraphSearchMode
} from '@baishou/shared'
import {
  Card,
  DEFAULT_STROKE_WIDTH,
  Input,
  SegmentedContent,
  SegmentedControl,
  useNativeTheme
} from '@baishou/ui/native'
import { GraphScreenNodeList } from './GraphScreenNodeList'
import { graphScreenSectionStyles as styles } from './graph-screen-section.styles'
import type { GraphEmbeddedViewMode } from './graph-screen.types'

export function GraphScreenSearchSection(props: {
  query: string
  onQueryChange: (value: string) => void
  searchMode: GraphSearchMode
  onSearchModeChange: (mode: GraphSearchMode) => void
  onSearch: (queryOrMode?: string | GraphSearchMode, mode?: GraphSearchMode) => void
  searching: boolean
  listed: {
    items: GraphInventoryNode[]
    total: number
    page: number
    totalPages: number
    showPagination: boolean
  }
  nodeCount: number
  edgeCount: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  onHitPress: (item: { id: string }) => void
  hideList?: boolean
  viewMode?: GraphEmbeddedViewMode
  onViewModeChange?: (mode: GraphEmbeddedViewMode) => void
  onOpenCreate?: () => void
  onOpenMerge?: () => void
  onOpenSettings?: () => void
  filterNodeTypes?: string[]
  isAllTypesSelected?: boolean
  isNodeTypeSelected?: (nodeType: string) => boolean
  onSelectAllTypes?: () => void
  onSelectNodeType?: (nodeType: string) => void
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => clearDebounce()
  }, [clearDebounce])

  const handleQueryChange = useCallback(
    (text: string) => {
      clearDebounce()
      props.onQueryChange(text)
      if (!text.trim()) {
        props.onSearch('', props.searchMode)
        return
      }
      debounceTimerRef.current = setTimeout(() => {
        props.onSearch(text, props.searchMode)
      }, 250)
    },
    [clearDebounce, props]
  )

  const handleClear = useCallback(() => {
    clearDebounce()
    props.onQueryChange('')
    props.onSearch('', props.searchMode)
  }, [clearDebounce, props])

  const handleModeChange = useCallback(
    (mode: GraphSearchMode) => {
      clearDebounce()
      props.onSearchModeChange(mode)
      if (props.query.trim()) {
        props.onSearch(props.query, mode)
      }
    },
    [clearDebounce, props]
  )

  const handleSubmit = useCallback(() => {
    clearDebounce()
    props.onSearch(props.query, props.searchMode)
  }, [clearDebounce, props])

  const placeholder =
    props.searchMode === 'semantic'
      ? t('graph.search_placeholder_semantic', '语义搜索')
      : t('graph.search_placeholder_text', '搜索节点')

  const searchInput =
    Platform.OS === 'android' ? (
      <View style={styles.androidSearchRow}>
        <Search size={16} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        <TextInput
          style={[styles.searchInput, { color: colors.textPrimary }]}
          value={props.query}
          onChangeText={handleQueryChange}
          placeholder={placeholder}
          placeholderTextColor={colors.textTertiary}
          returnKeyType="search"
          onSubmitEditing={handleSubmit}
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel={t('common.search', '搜索')}
        />
        {props.query.length > 0 ? (
          <TouchableOpacity
            onPress={handleClear}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            activeOpacity={0.7}
            accessibilityLabel={t('common.clear_search', '清除搜索')}
          >
            <X size={14} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
          </TouchableOpacity>
        ) : null}
      </View>
    ) : (
      <Input
        bare
        className="min-h-0 flex-1 border-0 bg-transparent px-0"
        value={props.query}
        onChangeText={handleQueryChange}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={handleSubmit}
        textAlignVertical="center"
        containerStyle={styles.searchInputWrap}
        style={[styles.searchInput, { color: colors.textPrimary }]}
        accessibilityLabel={t('common.search', '搜索')}
        leftSlot={
          <Search size={16} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        }
        rightSlot={
          props.query.length > 0 ? (
            <TouchableOpacity
              onPress={handleClear}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              activeOpacity={0.7}
              accessibilityLabel={t('common.clear_search', '清除搜索')}
            >
              <X size={14} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </TouchableOpacity>
          ) : undefined
        }
      />
    )

  const hasQuickActions = Boolean(props.onOpenCreate || props.onOpenMerge || props.onOpenSettings)

  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          {t('graph.search', '查找')}
        </Text>
        {hasQuickActions ? (
          <View style={styles.quickActionsRow}>
            {props.onOpenCreate ? (
              <Pressable
                onPress={props.onOpenCreate}
                accessibilityRole="button"
                accessibilityLabel={t('graph.create_node', '新建节点')}
                style={[
                  styles.quickActionBtn,
                  {
                    backgroundColor: colors.primaryLight,
                    borderColor: colors.primaryTrackMuted
                  }
                ]}
              >
                <Plus size={13} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                <Text style={[styles.quickActionText, { color: colors.primary }]}>
                  {t('graph.create_node', '新建节点')}
                </Text>
              </Pressable>
            ) : null}
            {props.onOpenMerge ? (
              <Pressable
                onPress={props.onOpenMerge}
                accessibilityRole="button"
                accessibilityLabel={t('graph.merge_nodes', '合并节点')}
                style={[
                  styles.quickActionBtn,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderControl
                  }
                ]}
              >
                <GitMerge
                  size={13}
                  color={colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
                <Text style={[styles.quickActionText, { color: colors.textPrimary }]}>
                  {t('graph.merge_nodes', '合并节点')}
                </Text>
              </Pressable>
            ) : null}
            {props.onOpenSettings ? (
              <Pressable
                onPress={props.onOpenSettings}
                accessibilityRole="button"
                accessibilityLabel={t('graph.side_settings', '设置')}
                style={[
                  styles.quickActionBtn,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderControl
                  }
                ]}
              >
                <SlidersHorizontal
                  size={13}
                  color={colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
                <Text style={[styles.quickActionText, { color: colors.textPrimary }]}>
                  {t('graph.side_settings', '设置')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <View style={styles.toolbar}>
        <View
          style={[
            styles.searchBox,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderControl
            }
          ]}
        >
          {searchInput}
        </View>
        <SegmentedControl
          size="small"
          stretch={false}
          value={props.searchMode}
          onChange={handleModeChange}
          options={[
            { value: 'text', label: t('graph.search_text', '名称') },
            { value: 'semantic', label: t('graph.search_semantic', '语义') }
          ]}
        />
      </View>

      {props.viewMode && props.onViewModeChange ? (
        <SegmentedControl
          size="small"
          accessibilityLabel={t('graph.view_mode', '显示方式')}
          value={props.viewMode}
          onChange={(value) => props.onViewModeChange?.(value as GraphEmbeddedViewMode)}
          options={[
            { value: 'list', label: t('graph.view_list', '列表') },
            { value: 'graph', label: t('graph.view_graph', '关系图') }
          ]}
        />
      ) : null}

      {props.filterNodeTypes && props.filterNodeTypes.length > 0 && props.onSelectNodeType ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.typeFilterScroll}
        >
          <Pressable
            onPress={props.onSelectAllTypes}
            accessibilityRole="button"
            style={[
              styles.typeFilterChip,
              {
                backgroundColor: props.isAllTypesSelected ? colors.primaryLight : colors.bgSurface,
                borderColor: props.isAllTypesSelected ? colors.primary : colors.borderSubtle
              }
            ]}
          >
            <Text
              style={[
                styles.typeFilterChipText,
                {
                  color: props.isAllTypesSelected ? colors.primary : colors.textSecondary,
                  fontWeight: props.isAllTypesSelected ? '600' : '500'
                }
              ]}
            >
              {t('graph.month_range_all', '全部')}
            </Text>
          </Pressable>
          {props.filterNodeTypes.map((nodeType) => {
            const active = props.isNodeTypeSelected ? props.isNodeTypeSelected(nodeType) : false
            const dotColor = graphNodeTypeColor(nodeType)
            return (
              <Pressable
                key={nodeType}
                onPress={() => props.onSelectNodeType?.(nodeType)}
                accessibilityRole="button"
                style={[
                  styles.typeFilterChip,
                  {
                    backgroundColor: active ? colors.primaryLight : colors.bgSurface,
                    borderColor: active ? colors.primary : colors.borderSubtle
                  }
                ]}
              >
                <View style={[styles.typeFilterDot, { backgroundColor: dotColor }]} />
                <Text
                  style={[
                    styles.typeFilterChipText,
                    {
                      color: active ? colors.primary : colors.textSecondary,
                      fontWeight: active ? '600' : '500'
                    }
                  ]}
                >
                  {t(
                    'graph.node_type.' + nodeType,
                    GRAPH_NODE_TYPE_LABEL_FALLBACKS[nodeType] ?? nodeType
                  )}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>
      ) : null}

      {graphInventoryHasItems(props.nodeCount) ? (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          {t('graph.inventory', '已有节点 {{nodeCount}} · 关系 {{edgeCount}}', {
            nodeCount: props.nodeCount,
            edgeCount: props.edgeCount
          })}
        </Text>
      ) : (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          {t(
            'graph.inventory_empty_desc',
            '整理日记后，人物、地点和事件会出现在这里。可点开卡片查看节点。'
          )}
        </Text>
      )}
      {props.searching ? (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          {t('graph.searching', '正在搜索…')}
        </Text>
      ) : null}
      {props.hideList ? null : (
        <SegmentedContent value={props.searchMode}>
          <GraphScreenNodeList
            items={props.listed.items}
            total={props.listed.total}
            page={props.listed.page}
            pageSize={props.pageSize}
            totalPages={props.listed.totalPages}
            showPagination={props.listed.showPagination}
            query={props.query}
            onPageChange={props.onPageChange}
            onPageSizeChange={props.onPageSizeChange}
            onOpenNode={(id) => props.onHitPress({ id })}
          />
        </SegmentedContent>
      )}
    </Card>
  )
}
