/* ihtml 标准库(无实例状态): i18n 字典、格式化、通用工具、零依赖 SVG 图表。
 * 由服务端与内核(ihtml.js)拼接成单个 /ihtml.js 下发; 经 window.__ihtmlLib 交接。 */
(() => {
  'use strict';

  /* ---------- i18n: 内核 chrome 文案(zh/en, 宿主可经 mount strings 覆写) ---------- */
  const I18N = {
    zh: {
      view_table: '表格', view_chart: '图表', view_measure: '比较指标', view_sort: '按{name}排序',
      view_snapshot: '数据快照', view_search: '筛选数据', view_count: '显示 {n} / {total} 行', view_empty: '没有匹配的数据',
      progress_minutes: '{n} 分钟前更新', progress_hours: '{n} 小时前更新', progress_days: '{n} 天前更新', progress_timestamp: '更新于 {time}',
      progress_updated: '{n}秒前更新', progress_updated_now: '刚收到回执', progress_retry: '可重试时间：{time}', progress_state_queued: '排队中', progress_state_waiting: '等待外部结果', progress_state_cooldown: '冷却等待', notifications_delete: '删除通知', notifications_clear: '清空通知', notifications_seen_error: '通知已显示，已读状态暂未同步。', history_title: '历史对话', history_back: '返回对话', history_loading: '正在读取…', chat_history_empty: '暂无历史对话', history_more: '更早的对话', history_retry: '重新加载', history_delete: '删除对话', history_error: '历史操作未完成，请重新核对记录。', history_unknown: '删除结果未确认，请到原记录核对，勿重复提交。',
      chat_entry: 'AI 助手', notifications_push_enable:'开启系统推送', notifications_push_disable:'关闭系统推送', notifications_push_unsupported:'此浏览器暂不支持系统推送；iPhone 请从主屏幕打开应用。', notifications_push_error:'系统推送尚未设置成功，请检查通知权限后重试。', chat_title: 'AI 助手', send: '发送', stop: '停止',
      chat_latest: '回到最新', new_session: '新对话', close: '关闭', settings: '页面设置', menu: '菜单', dialog: '对话框', page_actions: '页面操作', conversation: '与 AI 助手的对话',
      refresh_models: '刷新模型', model_list_failed: '模型列表加载失败，请刷新后重试。', model_placeholder: '选择已加载模型, 或直接输入模型名',
      agent_mode_label: '执行模式', agent_fast: 'Fast', agent_deep: 'Deep',
      agent_fast_hint: '低延迟单代理，适合直接问答和明确修改。',
      agent_deep_hint: '先规划并委派只读检查，适合复杂界面任务。',
      agent_deep_manual: '需确认的变更会暂停；确认只执行当前卡片，计划不会自动继续。',
      agent_plan: '计划', agent_plan_paused: '计划已暂停', agent_budget: '预算',
      agent_model_budget: '模型 {used}/{max}', agent_subtask_budget: '子任务 {used}/{max}', agent_tool_budget: '工具 {used}/{max}',
      agent_root: '主代理', agent_inspector: '页面检查', agent_reviewer: 'UI 验收',
      agent_status_pending: '待处理', agent_status_running: '进行中', agent_status_completed: '完成', agent_status_paused: '暂停', agent_status_error: '失败',
      agent_manual_confirm: '确认只执行此操作，不会自动继续其他操作；以实际结果为准。',
      agent_managed_confirm: '确认仅授权当前操作；完成后助手会继续处理原请求，后续变更会再次请求确认。',
      composer_placeholder: '输入问题…', composer_hint: 'Enter 发送 · Shift+Enter 换行',
      welcome: '你可以直接提问、分析业务数据，也可以明确要求创建或修改页面。回答会以合适的 HTML 结构展示在这里。',
      session_reset: '新会话已开始。之前的对话上下文已清空, 页面 Item 不受影响。',
      chat_background_running: '连接暂时断开，后台仍在继续；恢复后会接回原进度。', chat_background_stopping: '正在发送停止请求…', chat_background_stop_unsent: '停止请求未送达，后台可能仍在执行；请恢复网络后重试停止。', chat_reconnected: '连接已恢复，未重复提交原请求或操作。', chat_disconnected: '连接已断开，网络可用时将自动重连。', chat_connection_incompatible: '连接协议或响应异常，自动重连已停止，请刷新页面后核对原任务。', chat_connection_denied: '连接授权已失效，请重新登录后继续。', chat_turn_interrupted: '连接中断，本轮尚未完成；恢复连接后请继续核对原任务。',
      process: '处理记录', analyzing: '正在处理', thinking: '模型思考', done: '已完成', turn_stopped: '已请求停止', turn_failed: '处理失败',
      turn_stop_unknown: '已请求停止当前轮次。已开始的操作可能仍在收尾，请核对最终结果。',
      tool_running: '执行中', tool_pending: '待确认', tool_success: '完成', tool_accepted: '已提交', tool_error: '失败', tool_unknown: '结果未知', tools_unknown: '{n} 个操作待核对', execution_unknown: '未收到执行结果，操作可能已在服务端生效。请勿重复执行，先核对操作记录。', tool_cancelled: '已取消', tool_expired: '授权已过期', trace_accepted: '操作请求已受理', trace_expired: '确认授权已过期，请核对操作记录', tool_cancelling: '撤销中',
      risk_low: '低风险', risk_medium: '中风险', risk_high: '高风险', risk_blocked: '已拦截',
      confirm_run: '确认执行', cancel: '取消', confirmed_running: '已确认, 正在执行。', cancelled_not_run: '已撤销，操作未执行。',
      confirmation_connecting: '正在连接并提交确认…', cancellation_waiting: '正在向服务器撤销，等待确认…',
      confirmation_send_failed: '未能提交确认，操作尚未开始。', cancellation_send_failed: '未能发送撤销请求，操作仍待确认。',
      cancellation_ack_timeout: '未收到服务器撤销回执，执行状态未知。请重新连接后再确认。', cancellation_failed: '撤销失败，执行状态未确认。',
      confirm_expired: '确认授权已过期，不能再用此卡发起操作。已提交过的请求请核对原记录。', expires_in: '剩余', expires_at: '到期', review_confirmation_request: '请只核对本次选中的原操作记录：先查询这些记录及原任务的最新状态，对仍需执行的原范围重新预览并生成有效确认卡。已执行或结果未知的操作不得重复提交。本次仅核对，不代表批准任何变更。', restore_confirmation: '核对并恢复确认', restore_confirmation_hint: '历史记录不包含执行授权。先核对原操作，再生成有效确认卡；此步骤不会批准变更。', refresh_confirmation: '刷新预览', refresh_confirmation_request: '请继续原请求：先核对原任务，刷新过期预览并生成新的确认卡；不要重复提交已执行或结果未知的操作。',
      params_title: '操作参数', debug_title: '调试详情', tools_called: '调用 {n} 个工具',
      jobs_details: '查看任务', jobs_review: '去验收', jobs_open_failed: '无法打开任务，请刷新后再试。',
      jobs_title: '后台任务', jobs_pause: '暂停', jobs_resume: '继续', jobs_cancel: '取消任务', jobs_back: '返回',
      jobs_confirm: '确认取消', jobs_export: '导出结果', jobs_previous: '上一页', jobs_next: '下一页', jobs_empty: '暂无后台任务',
      jobs_failed: '暂时无法读取任务。', jobs_checking: '正在核对任务状态…', jobs_unknown: '操作结果尚未确认，请核对最新状态。',
      background_task_progress:'后台：{name} · {message}',background_tasks_progress:'后台进度 · {n} 项',background_tasks_count:'已报告 {n} 项后台进度',background_task_waiting:'正在等待后台结果，收到后继续处理',task_last_progress:'最后进度：{message}',task_state_paused:'已暂停',task_state_queued:'等待执行',task_state_running:'进行中',task_state_cancelling:'正在停止',task_state_completed:'调用已返回',task_state_failed:'调用失败',task_state_cancelled:'已取消',task_state_unknown:'结果待核对',
      answer_versions_window:'当前视图只保留最近64条阶段说明；较早内容以宿主保存的历史为准。',answer_versions:'阶段性说明 · {n} 条',answer_versions_count:'{n} 条阶段说明',answer_versions_note:'以下是任务较早阶段的说明；当前状态请以最新答复和操作回执为准。', process_steps: '处理过程', trace_completed: '本轮处理结束', agent_continuing:'正在继续处理原请求', background_call_returned:'后台调用已返回（{id}），业务结果以原回执为准', trace_tool_count: '{n} 条工具记录', trace_elapsed: '{n}秒', trace_elapsed_minutes:'{m}分{s}秒', trace_elapsed_hours:'{h}小时{m}分', steps_completed: '已完成 {n} 个步骤', tools_running: '正在执行 {n} 项', answering: '正在整理回答',
      reasoning_step: '分析摘要 {n}', reasoning_streaming: '正在分析', reasoning_complete: '分析完成', technical_details: '技术详情',
      submission_receipt: '提交回执', submission_only: '已提交表示请求已受理；最终处理结果请查看执行回执和助手答复。', request_summary: '请求摘要', result_data: '返回结果', diagnostic_data: '诊断信息', tool_reason: '为什么需要确认', review_list: '展开全部（共 {n} 项）', review_partial_list: '查看已显示的列表（{n} 项）', review_collection: '共 {n} 项', review_search: '筛选此列表', review_page: '第 {page}/{pages} 页 · {n} 项', review_no_matches: '没有匹配项', review_field: '设置项', review_before: '修改前', review_after: '修改后', review_missing: '未设置', review_partial: '这里只展示部分变更，请核对完整操作内容。',
      confirm_this_action: '确认此操作', dismiss_tool: '暂不执行', answer_complete: '回答已完成',
      tool_history_note:'记录说明', tool_history_readonly: '操作历史 · 确认范围与执行结果', tool_history_missing_proposal: '此旧记录未保存原确认范围；以下仅展示已保存的实际回执。', tool_history_more:'加载更早的操作记录',tool_history_more_failed:'加载失败，点击重试',
      tool_history_title: '操作回执 · {n} 项', tool_batch_title: '操作清单 · {n} 项', tool_batch_list: '查看完整操作清单（{n} 项）', tool_batch_confirm: '确认这 {n} 项操作', tool_batch_status: '待确认 {pending} · 处理中 {running} · 成功 {success} · 已受理 {accepted} · 异常 {error} · 结果未知 {unknown} · 已取消 {cancelled} · 已过期 {expired}',
      answer_complete_summary: '回答已完成：{summary}', answer_truncated: '回答过长，已仅展示前面部分。',
      answer_table: '数据表格', answer_code: '代码内容', opens_new_window: '在新窗口打开',
      confirmation_announced: '{name} 待确认，{risk}', tool_confirmed_announced: '已确认 {name}，正在执行', tool_dismissed_announced: '已暂不执行 {name}',
      confirmation_expired_announced: '{name} 的确认已过期', content_chars: '包含 {n} 个字符的内容', content_truncated: '内容过长，已截断。',
      confirmation_busy: '请先等待当前请求完成，再处理之前的确认卡。',
      tool_result_announced: '{name}：{status}。{summary}',
      tool_title_item_list: '查看页面模块', tool_title_item_get: '读取模块源码', tool_title_item_put: '创建或更新模块',
      tool_title_item_delete: '删除模块', tool_title_items_replace: '整体重建页面', tool_title_theme_get: '查看主题', tool_title_theme_set: '调整主题',
      tool_title_kv_get: '读取持久数据', tool_title_kv_set: '写入持久数据', tool_title_page_list: '查看页面列表', tool_title_page_set: '创建或更新页面',
      tool_title_page_delete: '删除页面', tool_title_api_probe: '检查业务接口', tool_title_revision_list: '查看历史快照', tool_title_revision_rollback: '回滚到快照',
      tool_title_page_errors: '查看页面报错', tool_title_template_get: '读取当前模板结构', tool_title_template_put: '保存当前模板草稿',
      tool_title_template_publish: '发布模板', tool_title_template_slot_delete: '删除模板区域', tool_title_unknown: '工具调用',
      tool_action_item_list: '查看当前页面模块', tool_action_item_get: '读取模块 {id}', tool_action_item_put: '创建或更新 {n} 个界面模块',
      tool_action_item_delete: '删除 {n} 个界面模块', tool_action_items_replace: '用 {n} 个模块整体重建页面', tool_action_theme_get: '读取页面主题',
      tool_action_theme_set: '更新 {n} 项主题设置', tool_action_kv_get: '读取数据 {key}', tool_action_kv_set: '写入数据 {key}',
      tool_action_page_list: '查看页面列表', tool_action_page_set: '创建或更新页面 {name}', tool_action_page_delete: '删除页面 {name}',
      tool_action_api_probe: '检查接口 {path}', tool_action_revision_list: '查看历史快照', tool_action_revision_rollback: '回滚到快照 {id}',
      tool_action_page_errors: '检查页面运行错误', tool_action_template_get: '读取 {page} 模板结构', tool_action_template_put: '保存 {page} 模板草稿',
      tool_action_template_publish: '发布模板 {id}', tool_action_template_slot_delete: '删除模板区域 {id}', tool_action_unknown: '执行 {name}',
      tool_fact_items: '模块数', tool_fact_item_id: '模块 ID', tool_fact_item_ids: '模块 ID', tool_fact_page: '页面', tool_fact_pages: '页面', tool_fact_scope: '作用范围',
      tool_fact_note: '变更说明', tool_fact_fields: '更改项', tool_fact_key: '数据键', tool_fact_route: '路由', tool_fact_title: '显示名称', tool_fact_path: '接口路径',
      tool_fact_query: '查询条件', tool_fact_revision: '版本', tool_fact_slot: '区域', tool_fact_limit: '数量上限', tool_fact_type: '类型', tool_fact_operation: '操作',
      tool_fact_content: '完整内容', tool_fact_value: '数据概要', tool_fact_template: '模板 ID',
      tool_scope_global: '全局', tool_scope_current: '当前页面', tool_page_root: '根页面', tool_yes: '是', tool_no: '否',
      tool_omitted_chars: '{n} 个字符，已折叠', tool_omitted_structure: '结构数据（约 {n} 个字符），已折叠', tool_omitted_entries: '{n} 项数据，已折叠',
      tool_redacted: '[已隐藏]', tool_more_entries: '…还有 {n} 项', tool_technical_truncated: '…（技术详情已截断）',
      tools_failed: '{n} 个工具失败', tools_pending: '{n} 个操作待确认', running_tool: '正在执行 {name}',
      empty_title: '这里还是一张白纸', empty_chat_hint: '告诉 AI 助手你想要什么界面, 它会当场为你搭出来, 并且一直记得。',
      empty_start: '开始对话', empty_api_hint: '还没有任何 UI Item。通过 API 写入第一组片段, 页面会立即呈现:',
      load_failed: '界面加载失败', retry: '重试', page_load_failed: '页面加载失败',
      auth_expired: '登录状态已过期, 请刷新页面或重新登录。', auth_missing: '缺少用户标识',
      auth_missing_hint: '服务端没有配置可信的用户认证。生产环境必须通过 WithUserResolver 对接已验证的会话或令牌。',
      offline: '实时更新已断开, 重连中…', readonly_note: '当前为只读访问', readonly_short: '只读',
      readonly_empty: '当前为只读访问，暂无可显示的内容。', previous_page: '上一页', next_page: '下一页',
      panel_title: '页面设置', panel_theme: '主题', panel_history: '历史', panel_errors: '错误',
      theme_mode: '明暗', theme_auto: '跟随系统', theme_light: '亮色', theme_dark: '暗色',
      theme_primary: '主色', theme_radius: '圆角', theme_color: '主题色 {color}',
      history_empty: '暂无历史快照。', rollback: '回滚到此', rollback_confirm_title: '回滚确认',
      rollback_confirm: '将恢复到该快照(当前状态也会先存为快照)。', rolled_back: '已回滚',
      errors_empty: '暂无页面错误。', items_label: '{n} 个 Item',
      safe_title: '安全模式', safe_hint: '未执行任何 UI Item。可以回滚到某个历史快照, 或让 AI 助手修复。',
      safe_readonly_hint: '未执行任何 UI Item。当前账号没有修改权限，请联系有权限的管理员处理。',
      safe_exit: '退出安全模式', codex_unavailable: 'Codex 暂不可用，请检查本机登录后刷新模型列表。', ai_unavailable: 'AI 服务未配置, 请联系管理员。',
      ai_preview: '演示预览：当前未连接真实 AI 模型，不会执行真实问答或页面修改。',
      model_needed: '请先选择或输入模型名', chat_broken: 'AI 连接失败', ws_lost: '连接已断开, 请重新发送',
      item_broken: 'Item "{id}" 执行失败: {msg}', loading: '加载中…', author_user: '你',
      panel_layout: '布局', layout_edit: '开启拖拽排版', layout_editing: '正在编辑布局',
      layout_done: '完成排版', layout_reset: '重置本页布局', layout_hint: '拖动顶部手柄换位置，拉右下角调宽高；也可聚焦手柄后用方向键调整，Home 恢复自动高度。',
      layout_mobile: '手机上不支持编辑布局', layout_saved: '布局已保存', layout_move: '移动 {title}', layout_resize: '调整 {title} 大小', layout_resize_short: '大小',
      layout_resize_width: '调整 {title} 宽度', layout_resize_width_short: '宽度',
      item_editor_title: '内容排版', item_editor_layout_mode: '排版模式', item_editor_auto: '自动排版', item_editor_free: '自由定位',
      item_editor_auto_hint: '拖动内容调整顺序，拉动边角调整大小。', item_editor_free_hint: '自由移动、缩放内容，并调整层级。',
      item_editor_save: '保存', item_editor_reload: '重新加载', item_editor_saving: '保存中…', item_editor_saved: '已保存', item_editor_done: '完成',
      item_editor_unsaved: '有未保存修改', item_editor_clean: '修改已保存', item_editor_conflict: '布局已在其他位置更新，请放弃本地修改并重新加载。', item_editor_load_failed: '读取布局失败', item_editor_save_failed: '保存失败',
      item_editor_current_items: '页面内容', item_editor_canvas: '编辑画布', item_editor_properties: '属性', item_editor_selected: '所选内容',
      item_editor_select_hint: '选择画布中的内容后编辑属性。', item_editor_no_selection: '请选择内容', item_editor_empty: '当前页面没有可编辑内容',
      item_editor_move: '拖动', item_editor_layer: '层级', item_editor_layer_up: '上移一层', item_editor_layer_down: '下移一层',
      item_editor_layout: '大小与位置', item_editor_span: '所占列数', item_editor_grid_span: '所占列数', item_editor_auto_height: '自动高度',
      item_editor_position: '位置', item_editor_size: '大小', item_editor_x: 'X', item_editor_y: 'Y', item_editor_width: '宽', item_editor_height: '高', item_editor_z: '层级', item_editor_z_index: '层级',
      item_editor_appearance: '外观', item_editor_background: '背景色', item_editor_background_color: '背景色', item_editor_color: '文字色', item_editor_text_color: '文字色',
      item_editor_radius: '圆角', item_editor_opacity: '透明度', item_editor_reset_size: '恢复默认大小', item_editor_reset_appearance: '恢复默认外观',
      item_editor_global: '全局内容', item_editor_page_item: '当前页内容',
      item_editor_discard: '放弃修改', item_editor_exit_hint: '退出会丢失尚未保存的排版和外观修改。',
      item_editor_delete_title: '删除内容', item_editor_delete_hint: '删除后无法撤销，确定删除这项内容吗？',
      item_editor_delete_global: '这是全局内容，删除后所有页面都会移除。确定删除吗？', item_editor_delete: '删除', item_editor_deleted: '已删除', item_editor_delete_failed: '删除失败',
      item_editor_style: '颜色', item_editor_clear: '清除', item_editor_color_placeholder: '#RRGGBB / rgb() / var()', item_editor_invalid_color: '请输入有效的纯色值',
      item_editor_columns: '列', item_editor_span_value: '宽 {value} 列', item_editor_main_area: '主内容区', item_editor_mobile_drag: '窄屏下请使用右侧数值精确调整',
      item_editor_snap: '吸附 {value}px', item_editor_drop_here: '放到这里', item_editor_drop_position: '放置位置 {value}/{total}',
      item_editor_content_min_span: '内容至少需要 {value} 列',
      item_editor_panel_hint: '直接调整当前页面已有内容的位置、大小、颜色和层级。', item_editor_edit_items: '编辑当前页面内容',
      item_editor_advanced_template: '高级：编辑空模板结构', item_editor_template_hint: '模板只定义空的容器和区域，不会预填或绑定页面内容。',
      template_edit: '编辑模板', template_title: '模板结构工作室', template_layers: '结构', template_properties: '属性',
      template_studio: '结构工作室', template_compare: '断点对比', template_preview_off: '内容预览已关闭',
      template_root: 'Root', template_container: 'Container', template_slot: 'Slot', template_add_container: '添加容器', template_add_slot: '添加插槽',
      template_empty_title: '空模板', template_empty_hint: '从 Container 或 Slot 开始搭建结构。业务内容不会出现在模板编辑器中。',
      template_mode: '排版', template_flow: '流式', template_grid: '网格', template_free: '自由', template_columns: '列数',
      template_direction: '方向', template_column: '纵向', template_row: '横向', template_wrap: '允许换行', template_align: '对齐',
      template_gap: '间距', template_padding: '内边距', template_width: '宽', template_height: '高', template_x: 'X', template_y: 'Y',
      template_name: '名称', template_delete: '删除', template_duplicate: '复制', template_undo: '撤销', template_redo: '重做',
      template_save: '保存草稿', template_saving: '保存中…', template_saved: '草稿已保存', template_unsaved: '有未保存修改',
      template_publish: '发布', template_publishing: '发布中…', template_unpublished: '未发布', template_published: '已发布 v{n}', template_draft_newer: '草稿有新改动', template_publish_failed: '发布失败',
      template_exit: '退出编辑', template_delete_title: '删除结构', template_delete_hint: '将同时删除其全部子层。此操作可以撤销。', template_exit_hint: '退出后将丢失尚未保存的模板修改。',
      template_desktop: '桌面', template_tablet: '平板', template_mobile: '手机', template_inherited: '继承',
      template_canvas: '模板画布', template_drop_here: '拖到这里', template_locked_root: 'Root 不能删除或移动',
      template_reorder_actions: '调整 {title} 的层级', template_move_up: '上移', template_move_down: '下移', template_indent: '缩进', template_outdent: '减少缩进',
      template_load_failed: '模板加载失败，请重试；远端模板未被覆盖', template_save_failed: '模板保存失败', template_min_height: '最小高度',
      template_conflict: '模板已在其他位置更新', template_reload: '载入远端版本',
      template_unassigned: '未放置内容', template_unassigned_empty: '没有未放置内容',
    },
    en: {
      view_table: 'Table', view_chart: 'Chart', view_measure: 'Measure', view_sort: 'Sort by {name}',
      view_snapshot: 'Snapshot', view_search: 'Filter rows', view_count: '{n} of {total} rows', view_empty: 'No matching rows',
      progress_minutes: 'Updated {n}m ago', progress_hours: 'Updated {n}h ago', progress_days: 'Updated {n}d ago', progress_timestamp: 'Updated {time}',
      progress_updated: 'Updated {n}s ago', progress_updated_now: 'Receipt just received', progress_retry: 'Retry time: {time}', progress_state_queued: 'Queued', progress_state_waiting: 'Waiting for external result', progress_state_cooldown: 'Cooling down', notifications_delete: 'Delete notification', notifications_clear: 'Clear notifications', notifications_seen_error: 'Notifications are shown; read status has not synced yet.', history_title: 'History', history_back: 'Back to chat', history_loading: 'Loading…', chat_history_empty: 'No saved conversations', history_more: 'Earlier conversations', history_retry: 'Reload', history_delete: 'Delete conversation', history_error: 'History request did not complete. Check the original record.', history_unknown: 'Deletion is unconfirmed. Check the original record; do not resubmit.',
      chat_entry: 'AI assistant', notifications_push_enable:'Enable system notifications', notifications_push_disable:'Disable system notifications', notifications_push_unsupported:'System notifications unavailable; on iPhone use the installed Home Screen app.', notifications_push_error:'Push setup failed. Check notification permission and retry.', chat_title: 'AI assistant', send: 'Send', stop: 'Stop',
      chat_latest: 'Jump to latest', new_session: 'New chat', close: 'Close', settings: 'Page settings', menu: 'Menu', dialog: 'Dialog', page_actions: 'Page actions', conversation: 'Conversation with the AI assistant',
      refresh_models: 'Refresh', model_list_failed: 'Could not load the model list. Refresh to try again.', model_placeholder: 'Pick a loaded model or type a name',
      agent_mode_label: 'Execution mode', agent_fast: 'Fast', agent_deep: 'Deep',
      agent_fast_hint: 'Low-latency single agent for direct questions and well-scoped changes.',
      agent_deep_hint: 'Plans first and delegates read-only checks for complex interface work.',
      agent_deep_manual: 'Changes requiring confirmation pause the plan. Confirming runs only that card and does not resume the plan.',
      agent_plan: 'Plan', agent_plan_paused: 'Plan paused', agent_budget: 'Budget',
      agent_model_budget: 'Model {used}/{max}', agent_subtask_budget: 'Subtasks {used}/{max}', agent_tool_budget: 'Tools {used}/{max}',
      agent_root: 'Main agent', agent_inspector: 'Page inspector', agent_reviewer: 'UI reviewer',
      agent_status_pending: 'Pending', agent_status_running: 'Running', agent_status_completed: 'Done', agent_status_paused: 'Paused', agent_status_error: 'Failed',
      agent_manual_confirm: 'Confirmation runs only this operation. Other operations do not resume automatically; verify the actual result.',
      agent_managed_confirm: 'Confirmation authorizes only this operation. The assistant then continues your request and asks again before further changes.',
      composer_placeholder: 'Ask a question…', composer_hint: 'Enter to send · Shift+Enter for a new line',
      welcome: 'Ask a question, analyze business data, or explicitly ask me to create or change the page. Answers appear here using an appropriate HTML structure.',
      session_reset: 'New session started. Conversation context cleared; page items are unaffected.',
      chat_background_running: 'Connection lost; work continues in the background and progress will resume.', chat_background_stopping: 'Sending stop request…', chat_background_stop_unsent: 'Stop request was not delivered; work may still be running. Reconnect and try stopping again.', chat_reconnected: 'Connection restored; no request or operation was resubmitted.', chat_disconnected: 'Disconnected. Reconnecting automatically when the network is available.', chat_connection_incompatible: 'Connection protocol or response error. Automatic reconnect stopped; refresh and verify the original task.', chat_connection_denied: 'Connection authorization expired. Sign in again to continue.', chat_turn_interrupted: 'Connection interrupted; this turn is incomplete. Verify the original task after reconnecting.',
      process: 'Work log', analyzing: 'Working', thinking: 'Model reasoning', done: 'Done', turn_stopped: 'Stop requested', turn_failed: 'Failed',
      turn_stop_unknown: 'Stop was requested. An operation that already started may still be finishing; verify its final result.',
      tool_running: 'Running', tool_pending: 'Confirm', tool_success: 'Done', tool_accepted: 'Submitted', tool_error: 'Failed', tool_unknown: 'Outcome unknown', tools_unknown: '{n} operations need verification', execution_unknown: 'No execution result was received. The operation may have committed. Do not repeat it; check the records first.', tool_cancelled: 'Cancelled', tool_expired: 'Authorization expired', trace_accepted: 'Operation request accepted', trace_expired: 'Confirmation expired; check operation records', tool_cancelling: 'Cancelling',
      risk_low: 'low risk', risk_medium: 'medium risk', risk_high: 'high risk', risk_blocked: 'blocked',
      confirm_run: 'Confirm', cancel: 'Cancel', confirmed_running: 'Confirmed, running.', cancelled_not_run: 'Revoked; the operation was not run.',
      confirmation_connecting: 'Connecting and submitting confirmation…', cancellation_waiting: 'Revoking on the server; waiting for confirmation…',
      confirmation_send_failed: 'Confirmation could not be submitted; the operation was not started.', cancellation_send_failed: 'The cancellation request could not be sent; the operation is still awaiting confirmation.',
      cancellation_ack_timeout: 'No cancellation acknowledgement was received; execution status is unknown. Reconnect before taking further action.', cancellation_failed: 'Cancellation failed; execution status is not confirmed.',
      confirm_expired: 'Authorization expired; this card can no longer start an operation. Check the original records for any previously submitted request.', expires_in: 'Time left', expires_at: 'Expires', review_confirmation_request: 'Only review the selected original operation records: check their latest state and original tasks, then refresh previews and issue valid confirmation cards for the original scope that still needs work. Do not resubmit completed or unknown operations. This is a review request, not approval for any change.', restore_confirmation: 'Review and restore confirmation', restore_confirmation_hint: 'History carries no execution authority. Review the original operations before issuing fresh confirmation cards; this does not approve changes.', refresh_confirmation: 'Refresh preview', refresh_confirmation_request: 'Continue the original request: verify the original task, refresh the expired preview and issue a new confirmation card. Do not repeat completed or unknown operations.',
      params_title: 'Parameters', debug_title: 'Debug', tools_called: '{n} tool calls',
      jobs_details: 'View task', jobs_review: 'Review delivery', jobs_open_failed: 'Unable to open this task. Refresh and try again.',
      jobs_title: 'Background tasks', jobs_pause: 'Pause', jobs_resume: 'Resume', jobs_cancel: 'Cancel task', jobs_back: 'Back',
      jobs_confirm: 'Confirm cancellation', jobs_export: 'Export result', jobs_previous: 'Previous', jobs_next: 'Next', jobs_empty: 'No background tasks',
      jobs_failed: 'Tasks are unavailable right now.', jobs_checking: 'Checking task status…', jobs_unknown: 'Outcome unconfirmed. Check the latest task status.',
      background_task_progress:'Background: {name} · {message}',background_tasks_progress:'Background progress · {n} items',background_tasks_count:'{n} reported background updates',background_task_waiting:'Waiting for background results before continuing',task_last_progress:'Last progress: {message}',task_state_paused:'Paused',task_state_queued:'Queued',task_state_running:'Running',task_state_cancelling:'Stopping',task_state_completed:'Call returned',task_state_failed:'Call failed',task_state_cancelled:'Cancelled',task_state_unknown:'Outcome unconfirmed',
      answer_versions_window:'This view retains the latest 64 stage updates. Earlier content depends on host history retention.',answer_versions:'Stage updates · {n}',answer_versions_count:'{n} stage updates',answer_versions_note:'These updates describe earlier stages of this task. Check the latest answer and operation receipts for the current status.', process_steps: 'Process', trace_completed: 'Turn finished', agent_continuing:'Continuing the original request', background_call_returned:'Background call returned ({id}); check the original receipt for the business outcome', trace_tool_count: '{n} tool records', trace_elapsed: '{n}s', trace_elapsed_minutes:'{m}m {s}s', trace_elapsed_hours:'{h}h {m}m', steps_completed: '{n} steps completed', tools_running: '{n} running', answering: 'Preparing the answer',
      reasoning_step: 'Reasoning step {n}', reasoning_streaming: 'Analyzing', reasoning_complete: 'Analysis complete', technical_details: 'Technical details',
      submission_receipt: 'Submission receipt', submission_only: 'Submitted means the request was accepted. See the execution receipts and assistant reply for the final outcome.', request_summary: 'Request summary', result_data: 'Result', diagnostic_data: 'Diagnostics', tool_reason: 'Why confirmation is required', review_list: 'Show all ({n} items)', review_partial_list: 'Review available list ({n} items)', review_collection: '{n} items', review_search: 'Filter this list', review_page: 'Page {page}/{pages} · {n} items', review_no_matches: 'No matching items', review_field: 'Setting', review_before: 'Before', review_after: 'After', review_missing: 'Not set', review_partial: 'Only part of the changes is shown. Review the complete operation.',
      confirm_this_action: 'Confirm this action', dismiss_tool: 'Not now', answer_complete: 'Answer complete',
      tool_history_note:'Record details', tool_history_readonly: 'Operation history · approved scope and results', tool_history_missing_proposal: 'The original approval scope was not saved for this older record. Only the saved receipt is shown.',tool_history_more:'Load earlier operations',tool_history_more_failed:'Loading failed. Retry',
      tool_history_title: 'Operation receipts · {n}', tool_batch_title: 'Operations · {n}', tool_batch_list: 'Review all {n} operations', tool_batch_confirm: 'Confirm these {n} operations', tool_batch_status: 'Pending {pending} · Running {running} · Succeeded {success} · Accepted {accepted} · Failed {error} · Unknown {unknown} · Cancelled {cancelled} · Expired {expired}',
      answer_complete_summary: 'Answer complete: {summary}', answer_truncated: 'This answer was too long, so only the first part is shown.',
      answer_table: 'Data table', answer_code: 'Code content', opens_new_window: 'opens in a new window',
      confirmation_announced: '{name} awaits confirmation, {risk}', tool_confirmed_announced: 'Confirmed {name}; running now', tool_dismissed_announced: 'Skipped {name}',
      confirmation_expired_announced: 'Confirmation for {name} expired', content_chars: 'Contains {n} characters of content', content_truncated: 'Long content was truncated.',
      confirmation_busy: 'Wait for the current request to finish before using an earlier confirmation card.',
      tool_result_announced: '{name}: {status}. {summary}',
      tool_title_item_list: 'View page modules', tool_title_item_get: 'Read module source', tool_title_item_put: 'Create or update modules',
      tool_title_item_delete: 'Delete modules', tool_title_items_replace: 'Rebuild the page', tool_title_theme_get: 'View theme', tool_title_theme_set: 'Adjust theme',
      tool_title_kv_get: 'Read persistent data', tool_title_kv_set: 'Write persistent data', tool_title_page_list: 'View pages', tool_title_page_set: 'Create or update a page',
      tool_title_page_delete: 'Delete page', tool_title_api_probe: 'Check business API', tool_title_revision_list: 'View history snapshots', tool_title_revision_rollback: 'Roll back to snapshot',
      tool_title_page_errors: 'View page errors', tool_title_template_get: 'Read current template structure', tool_title_template_put: 'Save current template draft',
      tool_title_template_publish: 'Publish template', tool_title_template_slot_delete: 'Delete template region', tool_title_unknown: 'Tool call',
      tool_action_item_list: 'View the current page modules', tool_action_item_get: 'Read module {id}', tool_action_item_put: 'Create or update {n} interface modules',
      tool_action_item_delete: 'Delete {n} interface modules', tool_action_items_replace: 'Rebuild the page with {n} modules', tool_action_theme_get: 'Read the page theme',
      tool_action_theme_set: 'Update {n} theme settings', tool_action_kv_get: 'Read data {key}', tool_action_kv_set: 'Write data {key}',
      tool_action_page_list: 'View the page list', tool_action_page_set: 'Create or update page {name}', tool_action_page_delete: 'Delete page {name}',
      tool_action_api_probe: 'Check API {path}', tool_action_revision_list: 'View history snapshots', tool_action_revision_rollback: 'Roll back to snapshot {id}',
      tool_action_page_errors: 'Check page runtime errors', tool_action_template_get: 'Read the {page} template structure', tool_action_template_put: 'Save the {page} template draft',
      tool_action_template_publish: 'Publish template {id}', tool_action_template_slot_delete: 'Delete template region {id}', tool_action_unknown: 'Run {name}',
      tool_fact_items: 'Modules', tool_fact_item_id: 'Module ID', tool_fact_item_ids: 'Module IDs', tool_fact_page: 'Page', tool_fact_pages: 'Pages', tool_fact_scope: 'Scope',
      tool_fact_note: 'Change note', tool_fact_fields: 'Changes', tool_fact_key: 'Data key', tool_fact_route: 'Route', tool_fact_title: 'Display name', tool_fact_path: 'API path',
      tool_fact_query: 'Query', tool_fact_revision: 'Revision', tool_fact_slot: 'Region', tool_fact_limit: 'Limit', tool_fact_type: 'Type', tool_fact_operation: 'Operation',
      tool_fact_content: 'Full content', tool_fact_value: 'Value summary', tool_fact_template: 'Template ID',
      tool_scope_global: 'Global', tool_scope_current: 'Current page', tool_page_root: 'root page', tool_yes: 'Yes', tool_no: 'No',
      tool_omitted_chars: '{n} characters, collapsed', tool_omitted_structure: 'Structure data (about {n} characters), collapsed', tool_omitted_entries: '{n} entries, collapsed',
      tool_redacted: '[hidden]', tool_more_entries: '…{n} more', tool_technical_truncated: '…(technical details truncated)',
      tools_failed: '{n} tools failed', tools_pending: '{n} pending confirmations', running_tool: 'Running {name}',
      empty_title: 'A blank canvas', empty_chat_hint: 'Tell the AI assistant what you want — it builds it live and remembers.',
      empty_start: 'Start chatting', empty_api_hint: 'No UI items yet. Put the first items via API:',
      load_failed: 'Failed to load', retry: 'Retry', page_load_failed: 'Failed to load page',
      auth_expired: 'Session expired. Refresh the page or sign in again.', auth_missing: 'Missing user identity',
      auth_missing_hint: 'The server has no trusted user authentication configured. Production hosts must connect WithUserResolver to a verified session or token.',
      offline: 'Live updates disconnected, retrying…', readonly_note: 'Read-only access', readonly_short: 'Read only',
      readonly_empty: 'This view is read-only and has no content to display.', previous_page: 'Previous page', next_page: 'Next page',
      panel_title: 'Page settings', panel_theme: 'Theme', panel_history: 'History', panel_errors: 'Errors',
      theme_mode: 'Mode', theme_auto: 'System', theme_light: 'Light', theme_dark: 'Dark',
      theme_primary: 'Primary', theme_radius: 'Radius', theme_color: 'Theme color {color}',
      history_empty: 'No snapshots yet.', rollback: 'Roll back', rollback_confirm_title: 'Confirm rollback',
      rollback_confirm: 'Restore this snapshot (current state is snapshotted first).', rolled_back: 'Rolled back',
      errors_empty: 'No page errors.', items_label: '{n} items',
      safe_title: 'Safe mode', safe_hint: 'No UI items were executed. Roll back to a snapshot or let the AI fix things.',
      safe_readonly_hint: 'No UI items were executed. This account cannot make changes; contact an administrator with write access.',
      safe_exit: 'Exit safe mode', codex_unavailable: 'Codex is unavailable. Check your local sign-in and refresh models.', ai_unavailable: 'AI service is not configured. Contact the administrator.',
      ai_preview: 'Demo preview: no real AI model is connected, so answers and page changes are not executed.',
      model_needed: 'Pick or type a model name first', chat_broken: 'AI connection failed', ws_lost: 'Connection lost, please resend',
      item_broken: 'Item "{id}" failed: {msg}', loading: 'Loading…', author_user: 'You',
      panel_layout: 'Layout', layout_edit: 'Enable drag layout', layout_editing: 'Editing layout',
      layout_done: 'Done', layout_reset: 'Reset page layout', layout_hint: 'Drag the top handle to reorder and the corner to resize. You can also focus a handle and use arrow keys; Home restores automatic height.',
      layout_mobile: 'Layout editing is unavailable on mobile', layout_saved: 'Layout saved', layout_move: 'Move {title}', layout_resize: 'Resize {title}', layout_resize_short: 'Size',
      layout_resize_width: 'Resize {title} width', layout_resize_width_short: 'Width',
      item_editor_title: 'Content layout', item_editor_layout_mode: 'Layout mode', item_editor_auto: 'Auto layout', item_editor_free: 'Free position',
      item_editor_auto_hint: 'Drag content to reorder it, and drag a corner to resize it.', item_editor_free_hint: 'Move, resize, and layer content freely.',
      item_editor_save: 'Save', item_editor_reload: 'Reload', item_editor_saving: 'Saving…', item_editor_saved: 'Saved', item_editor_done: 'Done',
      item_editor_unsaved: 'Unsaved changes', item_editor_clean: 'Changes saved', item_editor_conflict: 'The layout changed elsewhere. Discard local changes to reload it.', item_editor_load_failed: 'Could not load layout', item_editor_save_failed: 'Save failed',
      item_editor_current_items: 'Page content', item_editor_canvas: 'Editing canvas', item_editor_properties: 'Properties', item_editor_selected: 'Selected content',
      item_editor_select_hint: 'Select content on the canvas to edit its properties.', item_editor_no_selection: 'Select some content', item_editor_empty: 'This page has no editable content',
      item_editor_move: 'Drag', item_editor_layer: 'Layer', item_editor_layer_up: 'Bring forward', item_editor_layer_down: 'Send backward',
      item_editor_layout: 'Size and position', item_editor_span: 'Column span', item_editor_grid_span: 'Column span', item_editor_auto_height: 'Auto height',
      item_editor_position: 'Position', item_editor_size: 'Size', item_editor_x: 'X', item_editor_y: 'Y', item_editor_width: 'Width', item_editor_height: 'Height', item_editor_z: 'Layer', item_editor_z_index: 'Layer',
      item_editor_appearance: 'Appearance', item_editor_background: 'Background', item_editor_background_color: 'Background', item_editor_color: 'Text color', item_editor_text_color: 'Text color',
      item_editor_radius: 'Corner radius', item_editor_opacity: 'Opacity', item_editor_reset_size: 'Reset size', item_editor_reset_appearance: 'Reset appearance',
      item_editor_global: 'Global content', item_editor_page_item: 'Current-page content',
      item_editor_discard: 'Discard changes', item_editor_exit_hint: 'Exiting discards unsaved layout and appearance changes.',
      item_editor_delete_title: 'Delete content', item_editor_delete_hint: 'This cannot be undone. Delete this content?',
      item_editor_delete_global: 'This is global content. Deleting it removes it from every page. Continue?', item_editor_delete: 'Delete', item_editor_deleted: 'Deleted', item_editor_delete_failed: 'Delete failed',
      item_editor_style: 'Colors', item_editor_clear: 'Clear', item_editor_color_placeholder: '#RRGGBB / rgb() / var()', item_editor_invalid_color: 'Enter a valid solid color',
      item_editor_columns: 'cols', item_editor_span_value: '{value} columns wide', item_editor_main_area: 'Main content', item_editor_mobile_drag: 'Use the numeric controls for precise adjustments on narrow screens',
      item_editor_snap: 'Snap {value}px', item_editor_drop_here: 'Drop here', item_editor_drop_position: 'Drop position {value}/{total}',
      item_editor_content_min_span: 'Content needs at least {value} columns',
      item_editor_panel_hint: 'Adjust the position, size, colors, and layering of content already on this page.', item_editor_edit_items: 'Edit current page content',
      item_editor_advanced_template: 'Advanced: edit empty template', item_editor_template_hint: 'Templates define empty containers and regions; they do not prefill or bind page content.',
      template_edit: 'Edit template', template_title: 'Template structure studio', template_layers: 'Structure', template_properties: 'Properties',
      template_studio: 'Structure studio', template_compare: 'Breakpoint comparison', template_preview_off: 'Content preview is off',
      template_root: 'Root', template_container: 'Container', template_slot: 'Slot', template_add_container: 'Add container', template_add_slot: 'Add slot',
      template_empty_title: 'Empty template', template_empty_hint: 'Start with a Container or Slot. Business content is never shown in the template editor.',
      template_mode: 'Layout', template_flow: 'Flow', template_grid: 'Grid', template_free: 'Free', template_columns: 'Columns',
      template_direction: 'Direction', template_column: 'Column', template_row: 'Row', template_wrap: 'Wrap', template_align: 'Align',
      template_gap: 'Gap', template_padding: 'Padding', template_width: 'Width', template_height: 'Height', template_x: 'X', template_y: 'Y',
      template_name: 'Name', template_delete: 'Delete', template_duplicate: 'Duplicate', template_undo: 'Undo', template_redo: 'Redo',
      template_save: 'Save draft', template_saving: 'Saving…', template_saved: 'Draft saved', template_unsaved: 'Unsaved changes',
      template_publish: 'Publish', template_publishing: 'Publishing…', template_unpublished: 'Unpublished', template_published: 'Published v{n}', template_draft_newer: 'Draft has newer changes', template_publish_failed: 'Publish failed',
      template_exit: 'Exit editor', template_delete_title: 'Delete structure', template_delete_hint: 'All nested layers will also be removed. You can undo this action.', template_exit_hint: 'Exiting will discard unsaved template changes.',
      template_desktop: 'Desktop', template_tablet: 'Tablet', template_mobile: 'Mobile', template_inherited: 'Inherited',
      template_canvas: 'Template canvas', template_drop_here: 'Drop here', template_locked_root: 'Root cannot be deleted or moved',
      template_reorder_actions: 'Reorder {title}', template_move_up: 'Move up', template_move_down: 'Move down', template_indent: 'Indent', template_outdent: 'Outdent',
      template_load_failed: 'Template failed to load. Retry; the remote template was not changed', template_save_failed: 'Failed to save template', template_min_height: 'Min height',
      template_conflict: 'Template changed elsewhere', template_reload: 'Load remote version',
      template_unassigned: 'Unassigned content', template_unassigned_empty: 'No unassigned content',
    },
  };

  function makeT(locale, overrides) {
    const lang = String(locale || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
    const table = Object.assign({}, I18N[lang], overrides || {});
    return (key, vars) => {
      let s = table[key] != null ? table[key] : (I18N.zh[key] || key);
      if (vars) for (const k in vars) s = s.replace('{' + k + '}', vars[k]);
      return s;
    };
  }

  /* ---------- chatContent: 通用回答格式、Markdown 与传输预算 ----------
   * 这里只把 Markdown 转成 HTML 字符串，绝不把它视为可信 DOM。内核会把
   * Markdown 和显式 HTML 一并送入同一个 DOM 白名单清洗器。 */
  const chatContent = (() => {
    const KNOWN_FORMATS = new Set(['auto', 'html', 'markdown', 'text']);
    // Matches chat.Config's public maximum. The server default remains 256 KiB;
    // this browser ceiling merely avoids truncating a valid host override a
    // second time while retaining a non-disableable DOM/rendering boundary.
    const MAX_RENDER_BYTES = 512 * 1024;
    const HTML_TAGS = new Set(('article section header footer aside div span p br hr h1 h2 h3 h4 h5 h6 blockquote ' +
      'ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td pre code strong em b i u s del ins a ' +
      'details summary figure figcaption time mark kbd samp var cite abbr q data progress meter').split(' '));
    const linkTextFilters = (() => {
      try {
        return {
          whitespace: new RegExp('\\p{White_Space}+', 'gu'),
          invisible: new RegExp('[\\p{Default_Ignorable_Code_Point}\\u2800]+', 'gu'),
          marks: new RegExp('\\p{Mark}+', 'gu'),
        };
      } catch {
        return {
          whitespace: /\s+/g,
          invisible: /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0]+/g,
          marks: /[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1-\u05c2\u0610-\u061a\u064b-\u065f\u0670]+/g,
        };
      }
    })();

    function escapeHTML(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function normalizeFormat(value) {
      const raw = String(value == null ? '' : value).trim().toLowerCase();
      if (!raw) return 'auto';
      return KNOWN_FORMATS.has(raw) ? raw : 'text';
    }

    // The first explicit stream format locks that projection. assistant_reset
    // starts a fresh rendering stream; assistant_done is handled separately.
    function mergeFormat(current, incoming, reset) {
      const base = reset ? 'auto' : normalizeFormat(current);
      if (base !== 'auto') return base;
      if (incoming == null || String(incoming).trim() === '') return base;
      return normalizeFormat(incoming);
    }

    // A non-empty assistant_done format describes its authoritative snapshot.
    // Unknown values deliberately normalize to text; omission preserves the
    // format established by streaming deltas or legacy auto detection.
    function finalizeFormat(current, incoming) {
      const base = normalizeFormat(current);
      if (incoming == null || String(incoming).trim() === '') return base;
      return normalizeFormat(incoming);
    }

    function doneSnapshot(event) {
      const present = !!event && Object.prototype.hasOwnProperty.call(event, 'message') && typeof event.message === 'string';
      return { present, message: present ? event.message : '' };
    }

    function stripInlineCode(line) {
      const source = String(line || '');
      let output = '';
      let cursor = 0;
      while (cursor < source.length) {
        const start = source.indexOf('`', cursor);
        if (start < 0) { output += source.slice(cursor); break; }
        output += source.slice(cursor, start);
        let end = start + 1;
        while (source[end] === '`') end++;
        const marker = source.slice(start, end);
        const close = source.indexOf(marker, end);
        if (close < 0) break;
        cursor = close + marker.length;
      }
      return output;
    }

    function withoutCode(source) {
      const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
      let fence = '';
      return lines.map((line) => {
        const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (match) {
          if (!fence) fence = match[1][0];
          else if (match[1][0] === fence) fence = '';
          return '';
        }
        if (fence) return '';
        return stripInlineCode(line);
      }).join('\n');
    }

    // The auto detector is deliberately a single forward scan. A regex ending in
    // `[^>]*>` turns many unterminated tags into quadratic work on model output.
    function looksLikeHTML(source) {
      const clean = withoutCode(source);
      let open = -1;
      for (let index = 0; index < clean.length; index++) {
        const char = clean.charCodeAt(index);
        if (char === 60) { open = index; continue; } // <
        if (char !== 62 || open < 0) continue; // >
        if (index - open <= 512) {
          const match = /^<\s*\/?\s*([a-z][a-z0-9]*)\b/i.exec(clean.slice(open, index + 1));
          if (match && HTML_TAGS.has(match[1].toLowerCase())) return true;
        }
        open = -1;
      }
      return false;
    }

    function resolveFormat(format, source) {
      const normalized = normalizeFormat(format);
      if (normalized !== 'auto') return normalized;
      return looksLikeHTML(source) ? 'html' : 'markdown';
    }

    function clipUTF8(value, maxBytes) {
      const text = String(value == null ? '' : value);
      const limit = Math.max(0, Math.floor(Number(maxBytes) || 0));
      // Count the same scalar values as TextEncoder without allocating an
      // encoded copy of every token (or repeatedly encoding large prefixes).
      let end = 0, bytes = 0;
      while (end < text.length && bytes < limit) {
        const point = text.codePointAt(end);
        const width = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
        if (bytes + width > limit) break;
        bytes += width;
        end += width === 4 ? 2 : 1;
      }
      return { text: end === text.length ? text : text.slice(0, end), bytes, truncated: end < text.length };
    }

    function compactLinkLabel(value, maxCodePoints = 320) {
      const raw = String(value == null ? '' : value);
      let normalized = raw;
      try { normalized = normalized.normalize('NFKC'); } catch { /* Older engines use the explicit fallback ranges. */ }
      let label = normalized.replace(linkTextFilters.invisible, '');
      label = label.replace(linkTextFilters.whitespace, ' ').trim();
      const visible = !!label.replace(linkTextFilters.marks, '').trim();
      const points = Array.from(label);
      const limit = Math.max(2, Math.min(1024, Math.floor(Number(maxCodePoints) || 320)));
      const truncated = points.length > limit;
      if (truncated) label = points.slice(0, limit - 1).join('') + '…';
      return { text: label, visible, truncated };
    }

    let tokenSequence = 0;
    function tokenStore(source) {
      const values = [];
      let nonce = (++tokenSequence).toString(36) + Math.random().toString(36).slice(2, 12);
      let prefix = '\uE000IHTML_' + nonce + '_';
      // Bounded collision handling avoids an attacker-controlled O(n²) search.
      for (let attempt = 0; attempt < 3 && source.includes(prefix); attempt++) {
        nonce = (++tokenSequence).toString(36) + Math.random().toString(36).slice(2, 12);
        prefix = '\uE000IHTML_' + nonce + '_';
      }
      const suffix = '\uE001';
      return {
        put(value) { const index = values.push(String(value)) - 1; return prefix + index + suffix; },
        restore(value) {
          const pattern = new RegExp(prefix + '(\\d+)' + suffix, 'g');
          return String(value).replace(pattern, (_, index) => values[Number(index)] || '');
        },
      };
    }

    function protectCodeSpans(source, tokens) {
      let output = '';
      let cursor = 0;
      while (cursor < source.length) {
        const start = source.indexOf('`', cursor);
        if (start < 0) { output += source.slice(cursor); break; }
        output += source.slice(cursor, start);
        let end = start + 1;
        while (source[end] === '`') end++;
        const marker = source.slice(start, end);
        const close = source.indexOf(marker, end);
        if (close < 0) { output += source.slice(start); break; }
        output += tokens.put('<code>' + escapeHTML(source.slice(end, close).trim()) + '</code>');
        cursor = close + marker.length;
      }
      return output;
    }

    function protectLinks(source, tokens, depth) {
      let output = '';
      let cursor = 0;
      while (cursor < source.length) {
        const open = source.indexOf('[', cursor);
        if (open < 0) { output += source.slice(cursor); break; }
        const image = open > cursor && source[open - 1] === '!';
        const start = image ? open - 1 : open;
        output += source.slice(cursor, start);
        const closeLabel = source.indexOf(']', open + 1);
        if (closeLabel < 0) { output += source.slice(start); break; }
        if (source[closeLabel + 1] !== '(') {
          output += source.slice(start, closeLabel + 1);
          cursor = closeLabel + 1;
          continue;
        }
        const closeTarget = source.indexOf(')', closeLabel + 2);
        if (closeTarget < 0) { output += source.slice(start); break; }
        const label = source.slice(open + 1, closeLabel);
        const target = source.slice(closeLabel + 2, closeTarget).trim();
        const href = target.split(/\s+/, 1)[0] || '';
        if (!label || !href || label.length > 4096 || href.length > 4096) {
          output += source.slice(start, closeTarget + 1);
        } else if (image) {
          // Remote images are deliberately not part of the answer surface; retain
          // useful alternative text without creating a tracking request.
          output += tokens.put(inlineMarkdown(label, depth + 1));
        } else {
          output += tokens.put('<a href="' + escapeHTML(href) + '">' + inlineMarkdown(label, depth + 1) + '</a>');
        }
        cursor = closeTarget + 1;
      }
      return output;
    }

    function inlineMarkdown(source, depth = 0) {
      let text = String(source == null ? '' : source);
      if (!text || depth > 4) return escapeHTML(text);
      const tokens = tokenStore(text);

      // Code and links use forward-only scanners. Unclosed openers turn the
      // remaining input into plain text instead of repeatedly rescanning it.
      text = protectCodeSpans(text, tokens);
      text = text.replace(/\\([\\`*{}\[\]()#+\-.!_>~|])/g, (_, value) => tokens.put(escapeHTML(value)));
      text = protectLinks(text, tokens, depth);
      text = text.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/gi,
        (_, href) => tokens.put('<a href="' + escapeHTML(href) + '">' + escapeHTML(href) + '</a>'));

      text = escapeHTML(text)
        .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
        .replace(/(^|[^\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
        .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
        .replace(/ {2,}\n/g, '<br>\n')
        .replace(/\n/g, ' ');
      return tokens.restore(text);
    }

    function splitTableRow(line) {
      let source = String(line || '').trim();
      if (source.startsWith('|')) source = source.slice(1);
      if (source.endsWith('|') && !source.endsWith('\\|')) source = source.slice(0, -1);
      const cells = [];
      let cell = '';
      let codeFence = 0;
      for (let index = 0; index < source.length; index++) {
        const ch = source[index];
        if (ch === '\\' && index + 1 < source.length) {
          const next = source[index + 1];
          if (next === '|' || next === '\\') { cell += next; index++; continue; }
        }
        if (ch === '`') {
          let end = index;
          while (source[end] === '`') end++;
          const width = end - index;
          codeFence = codeFence === width ? 0 : (codeFence || width);
          cell += source.slice(index, end);
          index = end - 1;
          continue;
        }
        if (ch === '|' && !codeFence) { cells.push(cell.trim()); cell = ''; continue; }
        cell += ch;
      }
      cells.push(cell.trim());
      return cells;
    }

    function tableDelimiter(line) {
      if (!String(line || '').includes('|')) return null;
      const cells = splitTableRow(line);
      if (!cells.length || cells.some((cell) => !/^:?-{3,}:?$/.test(cell.replace(/\s/g, '')))) return null;
      return cells.map((cell) => {
        const clean = cell.replace(/\s/g, '');
        return clean.startsWith(':') && clean.endsWith(':') ? 'center' : (clean.endsWith(':') ? 'right' : (clean.startsWith(':') ? 'left' : ''));
      });
    }

    function markdownToHTML(source, depth = 0) {
      const lines = String(source == null ? '' : source).replace(/\r\n?/g, '\n').split('\n');
      const output = [];
      let index = 0;
      const isFence = (line) => /^ {0,3}(?:`{3,}|~{3,})/.test(line || '');
      const isList = (line) => /^ {0,3}(?:[-+*]|\d+[.)])\s+\S/.test(line || '');
      const isHeading = (line) => /^ {0,3}#{1,6}\s+\S/.test(line || '');
      const isQuote = (line) => /^ {0,3}>/.test(line || '');
      const isRule = (line) => /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line || '');

      while (index < lines.length) {
        const line = lines[index];
        if (!line.trim()) { index++; continue; }

        const fence = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)?.*$/.exec(line);
        if (fence) {
          const marker = fence[1];
          const language = /^[A-Za-z0-9_-]{1,40}$/.test(fence[2] || '') ? fence[2] : '';
          const body = [];
          index++;
          const closing = new RegExp('^ {0,3}' + (marker[0] === '`' ? '`' : '~') + '{' + marker.length + ',}\\s*$');
          while (index < lines.length && !closing.test(lines[index])) body.push(lines[index++]);
          const complete = index < lines.length;
          if (complete) index++;
          output.push('<pre><code' + (language && (language !== 'ihtml-view' || complete) ? ' class="language-' + language + '"' : '') + '>' + escapeHTML(body.join('\n')) + '</code></pre>');
          continue;
        }

        const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
        if (heading) {
          const level = heading[1].length;
          output.push('<h' + level + '>' + inlineMarkdown(heading[2]) + '</h' + level + '>');
          index++;
          continue;
        }
        if (index + 1 < lines.length && line.trim() && /^ {0,3}(?:=+|-+)\s*$/.test(lines[index + 1]) && !line.includes('|')) {
          const level = lines[index + 1].trim().startsWith('=') ? 1 : 2;
          output.push('<h' + level + '>' + inlineMarkdown(line.trim()) + '</h' + level + '>');
          index += 2;
          continue;
        }
        if (isRule(line)) { output.push('<hr>'); index++; continue; }

        if (isQuote(line)) {
          const quote = [];
          while (index < lines.length && isQuote(lines[index])) quote.push(lines[index++].replace(/^ {0,3}>\s?/, ''));
          output.push('<blockquote>' + (depth < 8 ? markdownToHTML(quote.join('\n'), depth + 1) : '<p>' + inlineMarkdown(quote.join(' ')) + '</p>') + '</blockquote>');
          continue;
        }

        const alignments = index + 1 < lines.length && line.includes('|') ? tableDelimiter(lines[index + 1]) : null;
        if (alignments) {
          const headers = splitTableRow(line);
          if (headers.length === alignments.length) {
            index += 2;
            const rows = [];
            while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
              const cells = splitTableRow(lines[index++]);
              while (cells.length < headers.length) cells.push('');
              rows.push(cells.slice(0, headers.length));
            }
            const style = (value) => value ? ' style="text-align: ' + value + '"' : '';
            output.push('<table><thead><tr>' + headers.map((cell, column) => '<th scope="col"' + style(alignments[column]) + '>' + inlineMarkdown(cell) + '</th>').join('') + '</tr></thead>' +
              (rows.length ? '<tbody>' + rows.map((row) => '<tr>' + row.map((cell, column) => '<td' + style(alignments[column]) + '>' + inlineMarkdown(cell) + '</td>').join('') + '</tr>').join('') + '</tbody>' : '') + '</table>');
            continue;
          }
        }

        const firstList = /^ {0,3}([-+*]|\d+[.)])\s+(.+)$/.exec(line);
        if (firstList) {
          const ordered = /^\d/.test(firstList[1]);
          const tag = ordered ? 'ol' : 'ul';
          const start = ordered ? Math.max(1, Number.parseInt(firstList[1], 10) || 1) : 1;
          const items = [];
          while (index < lines.length) {
            const item = /^ {0,3}([-+*]|\d+[.)])\s+(.+)$/.exec(lines[index]);
            if (!item || /^\d/.test(item[1]) !== ordered) break;
            const parts = [item[2]];
            index++;
            while (index < lines.length && /^ {2,}\S/.test(lines[index]) && !isList(lines[index])) parts.push(lines[index++].trim());
            items.push(parts.join(' '));
          }
          output.push('<' + tag + (ordered && start !== 1 ? ' start="' + start + '"' : '') + '>' + items.map((item) => '<li>' + inlineMarkdown(item) + '</li>').join('') + '</' + tag + '>');
          continue;
        }

        const paragraph = [line.trim()];
        index++;
        while (index < lines.length && lines[index].trim()) {
          if (isFence(lines[index]) || isHeading(lines[index]) || isList(lines[index]) || isQuote(lines[index]) || isRule(lines[index])) break;
          if (index + 1 < lines.length && lines[index].includes('|') && tableDelimiter(lines[index + 1])) break;
          paragraph.push(lines[index++].trim());
        }
        output.push('<p>' + inlineMarkdown(paragraph.join('\n')) + '</p>');
      }
      return output.join('\n');
    }

    return Object.freeze({ maxRenderBytes: MAX_RENDER_BYTES, escapeHTML, normalizeFormat, mergeFormat, finalizeFormat, doneSnapshot, looksLikeHTML, resolveFormat, clipUTF8, compactLinkLabel, inlineMarkdown, splitTableRow, markdownToHTML });
  })();

  /* ---------- chatAgent: Fast/Deep 能力选择与事件投影纯函数 ---------- */
  const chatAgent = (() => {
    const KNOWN_MODES = ['fast', 'deep'];
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const count = (value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
    };

    function normalizeModes(value) {
      const seen = new Set();
      for (const raw of Array.isArray(value) ? value : []) {
        const mode = String(raw || '').trim().toLowerCase();
        if (KNOWN_MODES.includes(mode)) seen.add(mode);
      }
      // Missing/empty legacy capabilities fall back to Fast; an explicit
      // supported list must not gain capabilities the server did not declare.
      return seen.size ? Array.from(seen) : ['fast'];
    }

    function selectMode(modes, preferred) {
      const available = normalizeModes(modes);
      const wanted = String(preferred || '').trim().toLowerCase();
      return available.includes(wanted) ? wanted : available[0];
    }

    function requestSnapshot(modes, preferred, model, modelSelect) {
      return {
        agentMode: selectMode(modes, preferred),
        model: modelSelect ? String(model || '').trim() : '',
      };
    }

    function cancelToolEvent(call) {
      return {
        type: 'cancel_tool',
        tool_call: call && typeof call === 'object' ? call : null,
      };
    }

    function cancelAckMatches(call, event) {
      const card = call && typeof call === 'object' ? call : {};
      const ack = event && typeof event === 'object' ? event : {};
      const cardID = String(card.id || '');
      const cardNonce = String(card.confirmation_nonce || '');
      const ackID = String(ack.tool_id || '');
      const ackNonce = String(ack.confirmation_nonce || '');
      // Every signed card has a unique nonce and the new acknowledgement
      // protocol always echoes it. A tool id alone is ambiguous across turns.
      if (!cardNonce || !ackNonce || cardNonce !== ackNonce) return false;
      // ID is optional for provider compatibility, but if either side supplies
      // one both sides must agree; never silently downgrade a two-part key.
      if (cardID || ackID) return !!cardID && !!ackID && cardID === ackID;
      return true;
    }

    // A normal turn stop only tells us that cancellation was requested. It
    // must never revoke a separate, signed confirmation card, and a tool that
    // already started may ignore context cancellation. Project that ambiguity
    // to an unknown card for writes, never claiming the effect was cancelled.
    function statusAfterTurnStop(status, mutating = false) {
      return String(status || '') === 'running' ? (mutating ? 'unknown' : 'error') : String(status || '');
    }

    // Once cancel_tool was put on the wire, losing the acknowledgement makes
    // execution state unknown. Callers may request terminal handling earlier,
    // but may never downgrade a sent request back to an actionable card.
    function cancellationFailureTerminal(cancelSent, requestedTerminal) {
      return !!cancelSent || !!requestedTerminal;
    }

    function streamRenderDelay(lastRenderedAt, now, interval) {
      const last = Number(lastRenderedAt) || 0;
      const current = Math.max(0, Number(now) || 0);
      const minimum = Math.max(16, Math.min(250, Number(interval) || 80));
      return Math.max(0, Math.min(minimum, minimum - Math.max(0, current - last)));
    }

    function initialState(mode) {
      return { mode: selectMode(['fast', 'deep'], mode), plan: [], agents: {}, budget: null, manualPaused: false };
    }

    function agentKey(agent) {
      if (!agent || typeof agent !== 'object') return '';
      if (String(agent.agent || '') === 'root') return 'root';
      return String(agent.task_id || (String(agent.agent || 'agent') + ':' + String(agent.phase || 'turn')));
    }

    // Deep 事件是完整状态快照而不是日志：Plan 整体替换，Agent 原位更新，
    // Budget 只保留最新一份。这避免长任务把助手布局不断撑高。
    function project(state, event) {
      const previous = state && typeof state === 'object' ? state : initialState('fast');
      const out = {
        mode: previous.mode === 'deep' ? 'deep' : 'fast',
        plan: Array.isArray(previous.plan) ? clone(previous.plan) : [],
        agents: previous.agents && typeof previous.agents === 'object' ? clone(previous.agents) : {},
        budget: previous.budget && typeof previous.budget === 'object' ? clone(previous.budget) : null,
        manualPaused: !!previous.manualPaused,
      };
      const ev = event && typeof event === 'object' ? event : {};
      if (ev.type === 'assistant_plan') {
        out.plan = (Array.isArray(ev.plan) ? ev.plan : []).slice(0, 12).map((item, index) => ({
          id: String(item && item.id || 'step-' + (index + 1)),
          content: String(item && item.content || '').slice(0, 400),
          status: ['pending', 'in_progress', 'completed'].includes(String(item && item.status)) ? String(item.status) : 'pending',
        })).filter((item) => item.content);
        out.mode = 'deep';
      }
      const agent = ev.agent && typeof ev.agent === 'object' ? ev.agent : null;
      if (agent) {
        if (String(agent.mode || '').toLowerCase() === 'deep') out.mode = 'deep';
        if (String(agent.phase || '') !== 'budget') {
          const key = agentKey(agent);
          if (key) out.agents[key] = {
            mode: String(agent.mode || out.mode), agent: String(agent.agent || 'root'),
            task_id: String(agent.task_id || ''), parent_task_id: String(agent.parent_task_id || ''),
            phase: String(agent.phase || ''), status: String(agent.status || 'running'),
            summary: String(agent.summary || '').slice(0, 500), approval_resume: String(agent.approval_resume || ''),
          };
          const keys = Object.keys(out.agents);
          while (keys.length > 32) {
            const oldest = keys.shift();
            if (oldest === 'root') keys.push(oldest);
            else delete out.agents[oldest];
          }
        }
        if (String(agent.approval_resume || '') === 'manual_tool_only' && String(agent.phase || '') === 'approval') out.manualPaused = true;
      }
      if (ev.budget && typeof ev.budget === 'object') {
        out.budget = {
          model_calls: count(ev.budget.model_calls), max_model_calls: count(ev.budget.max_model_calls),
          subtasks: count(ev.budget.subtasks), max_subtasks: count(ev.budget.max_subtasks),
          tool_calls: count(ev.budget.tool_calls), max_tool_calls: count(ev.budget.max_tool_calls),
          max_tool_calls_per_tool: count(ev.budget.max_tool_calls_per_tool),
          max_repeated_tool_calls: count(ev.budget.max_repeated_tool_calls),
          tool_budget_code: String(ev.budget.tool_budget_code || '').slice(0, 120),
          tool_budget_limit: String(ev.budget.tool_budget_limit || '').slice(0, 120),
          tool_budget_tool: String(ev.budget.tool_budget_tool || '').slice(0, 120),
          deadline_unix_ms: count(ev.budget.deadline_unix_ms),
        };
      }
      const call = ev.tool_call && typeof ev.tool_call === 'object' ? ev.tool_call : null;
      if (call && String(call.approval_resume || '') === 'manual_tool_only') {
        out.mode = 'deep';
        out.manualPaused = true;
      }
      return out;
    }

    function budgetParts(value) {
      const budget = value && typeof value === 'object' ? value : {};
      return {
        modelCalls: count(budget.model_calls), maxModelCalls: count(budget.max_model_calls),
        subtasks: count(budget.subtasks), maxSubtasks: count(budget.max_subtasks),
        toolCalls: count(budget.tool_calls), maxToolCalls: count(budget.max_tool_calls),
        maxToolCallsPerTool: count(budget.max_tool_calls_per_tool),
        maxRepeatedToolCalls: count(budget.max_repeated_tool_calls),
        toolBudgetCode: String(budget.tool_budget_code || ''),
        toolBudgetLimit: String(budget.tool_budget_limit || ''),
        toolBudgetTool: String(budget.tool_budget_tool || ''),
      };
    }

    return {
      normalizeModes, selectMode, requestSnapshot, cancelToolEvent, cancelAckMatches,
      statusAfterTurnStop, cancellationFailureTerminal, streamRenderDelay,
      initialState, project, budgetParts,
    };
  })();

  /* ---------- chatTrace: 将工具协议事件投影为可读、脱敏的界面数据 ---------- */
  const chatTrace = (() => {
    const TITLE_LIMIT = 120;
    const ACTION_LIMIT = 320;
    const SUMMARY_LIMIT = 32768;
    const FACT_LIMIT = 32768;
    const TECHNICAL_LIMIT = 5000;
    const COLLECTION_LIMIT = 24;
    const SENSITIVE_KEY = /(?:authorization|auth|token|secret|password|passwd|cookie|credential|apikey|session|sessionid|sessionkey|nonce|signature|privatekey)$/;
    const HEAVY_KEY = /^(?:content|html|css|js|javascript|code|script|template|value)$/i;
    const TOOL_META = {
      ui_item_list: ['tool_title_item_list', 'tool_action_item_list'],
      ui_item_get: ['tool_title_item_get', 'tool_action_item_get'],
      ui_item_put: ['tool_title_item_put', 'tool_action_item_put'],
      ui_item_delete: ['tool_title_item_delete', 'tool_action_item_delete'],
      ui_items_replace: ['tool_title_items_replace', 'tool_action_items_replace'],
      ui_theme_get: ['tool_title_theme_get', 'tool_action_theme_get'],
      ui_theme_set: ['tool_title_theme_set', 'tool_action_theme_set'],
      ui_kv_get: ['tool_title_kv_get', 'tool_action_kv_get'],
      ui_kv_set: ['tool_title_kv_set', 'tool_action_kv_set'],
      ui_page_list: ['tool_title_page_list', 'tool_action_page_list'],
      ui_page_set: ['tool_title_page_set', 'tool_action_page_set'],
      ui_page_delete: ['tool_title_page_delete', 'tool_action_page_delete'],
      api_probe: ['tool_title_api_probe', 'tool_action_api_probe'],
      ui_revision_list: ['tool_title_revision_list', 'tool_action_revision_list'],
      ui_revision_rollback: ['tool_title_revision_rollback', 'tool_action_revision_rollback'],
      ui_page_errors: ['tool_title_page_errors', 'tool_action_page_errors'],
      ui_template_get: ['tool_title_template_get', 'tool_action_template_get'],
      ui_template_put_current: ['tool_title_template_put', 'tool_action_template_put'],
      ui_template_publish: ['tool_title_template_publish', 'tool_action_template_publish'],
      ui_template_slot_delete: ['tool_title_template_slot_delete', 'tool_action_template_slot_delete'],
    };

    const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);

    function isSensitiveKey(key) {
      const normalized = String(key == null ? '' : key).toLowerCase().replace(/[^a-z0-9]/g, '');
      return !!normalized && SENSITIVE_KEY.test(normalized);
    }

    function clip(value, limit) {
      const text = String(value == null ? '' : value);
      if (text.length <= limit) return text;
      return text.slice(0, Math.max(0, limit - 1)).trimEnd() + '…';
    }

    // 技术字符串也可能来自旧协议的 tool_input；即使无法解析 JSON，也不回显凭据。
    function redactText(value) {
      return String(value == null ? '' : value)
        .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
        .replace(/((?:authorization|confirmation[_-]?token|access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?(?:id|key|token)|private[_-]?key|client[_-]?secret|api[_-]?key|password|secret|cookie)\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi, '$1[redacted]');
    }

    function safeText(value, limit) {
      return clip(redactText(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''), limit);
    }

    function parseMaybeJSON(value) {
      if (typeof value !== 'string') return value;
      const trimmed = value.trim();
      if (!trimmed || !['{', '[', '"'].includes(trimmed[0])) return value;
      try { return JSON.parse(trimmed); } catch (_) { return value; }
    }

    function measuredLength(value) {
      try { return JSON.stringify(value).length; } catch (_) { return String(value == null ? '' : value).length; }
    }

    function heavySummary(value, key, t) {
      const length = measuredLength(value);
      if (typeof value === 'string') return t('tool_omitted_chars', { n: value.length });
      if (/^template$/i.test(key)) return t('tool_omitted_structure', { n: length });
      const count = Array.isArray(value) ? value.length : (value && typeof value === 'object' ? Object.keys(value).length : 1);
      return t('tool_omitted_entries', { n: count });
    }

    function sanitizeValue(value, key, t, depth, seen) {
      if (isSensitiveKey(key)) return undefined;
      if (value == null || typeof value === 'boolean') return value;
      if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
      if (typeof value === 'bigint') return String(value);
      if (typeof value === 'string') {
        if (HEAVY_KEY.test(String(key || '')) && value.length > 160) return heavySummary(value, key, t);
        return safeText(value, 800);
      }
      if (typeof value !== 'object') return safeText(value, 200);
      if (HEAVY_KEY.test(String(key || '')) && measuredLength(value) > 240) return heavySummary(value, key, t);
      if (depth >= 6) return t('tool_omitted_structure', { n: measuredLength(value) });
      if (seen.has(value)) return '[circular]';
      seen.add(value);
      if (Array.isArray(value)) {
        const output = value.slice(0, COLLECTION_LIMIT).map((entry) => sanitizeValue(entry, '', t, depth + 1, seen));
        if (value.length > COLLECTION_LIMIT) output.push(t('tool_more_entries', { n: value.length - COLLECTION_LIMIT }));
        seen.delete(value);
        return output;
      }
      const output = {};
      const entries = Object.entries(value);
      let used = 0;
      for (const [rawKey, entry] of entries) {
        if (used >= COLLECTION_LIMIT || isSensitiveKey(rawKey)) continue;
        const cleanKey = safeText(rawKey, 80);
        const cleanValue = sanitizeValue(entry, rawKey, t, depth + 1, seen);
        if (cleanKey && cleanValue !== undefined) {
          output[cleanKey] = cleanValue;
          used++;
        }
      }
      if (entries.length > used) output['…'] = t('tool_more_entries', { n: entries.length - used });
      seen.delete(value);
      return output;
    }

    function technicalText(value, t) {
      if (value == null || value === '') return '';
      const parsed = parseMaybeJSON(value);
      const sanitized = sanitizeValue(parsed, '', t, 0, new WeakSet());
      if (sanitized === undefined) return '';
      let output;
      if (typeof sanitized === 'string') output = sanitized;
      else {
        try { output = JSON.stringify(sanitized, null, 2); } catch (_) { output = safeText(sanitized, TECHNICAL_LIMIT); }
      }
      output = safeText(output, TECHNICAL_LIMIT);
      if (output.length >= TECHNICAL_LIMIT) output = clip(output, TECHNICAL_LIMIT - t('tool_technical_truncated').length - 1) + '\n' + t('tool_technical_truncated');
      return output;
    }

    function asObject(value) {
      const parsed = parseMaybeJSON(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }

    function factValue(value, t) {
      if (value == null || value === '') return '';
      if (Array.isArray(value)) {
        // 复杂列表复用现有递归脱敏摘要，避免目标对象被显示成 [object Object]。
        if(value.some(entry=>entry&&typeof entry==='object'))return clip(technicalText(value,t).replace(/\s+/g,' '),FACT_LIMIT);
        const visible = value.slice(0, 8).map((entry) => safeText(entry, 60)).filter(Boolean);
        if (value.length > 8) visible.push(t('tool_more_entries', { n: value.length - 8 }));
        return clip(visible.join(', '), FACT_LIMIT);
      }
      if (typeof value === 'object') return clip(technicalText(value, t).replace(/\s+/g, ' '), FACT_LIMIT);
      return safeText(value, FACT_LIMIT);
    }

    function pushFact(facts, label, value, t) {
      const cleanLabel = safeText(label, 80);
      const cleanValue = factValue(value, t);
      if (!cleanLabel || !cleanValue) return;
      if (!facts.some((fact) => fact.label === cleanLabel && fact.value === cleanValue)) facts.push({ label: cleanLabel, value: cleanValue });
    }

    function pageLabel(page, t) {
      const value = safeText(page, FACT_LIMIT);
      return value || t('tool_page_root');
    }

    function itemFacts(items, facts, t) {
      const safeItems = Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
      pushFact(facts, t('tool_fact_items'), safeItems.length, t);
      const ids = safeItems.map((item) => item.id).filter(Boolean);
      if (ids.length) pushFact(facts, t('tool_fact_item_ids'), ids, t);
      const pages = Array.from(new Set(safeItems.map((item) => item.page ? safeText(item.page, 80) : t('tool_scope_global'))));
      if (pages.length) pushFact(facts, t('tool_fact_pages'), pages, t);
      const types = Array.from(new Set(safeItems.map((item) => item.type).filter(Boolean)));
      if (types.length) pushFact(facts, t('tool_fact_type'), types, t);
      return safeItems.length;
    }

    function actionAndFacts(name, body, t) {
      const facts = [];
      const meta = TOOL_META[name];
      let vars = { name: safeText(name, 100) || t('tool_title_unknown'), n: 0, id: '', key: '', path: '', page: t('tool_page_root') };
      switch (name) {
        case 'ui_item_list':
          if (body.include_content === true) pushFact(facts, t('tool_fact_content'), t('tool_yes'), t);
          break;
        case 'ui_item_get':
          vars.id = safeText(body.id, 120);
          pushFact(facts, t('tool_fact_item_id'), body.id, t);
          break;
        case 'ui_item_put':
        case 'ui_items_replace':
          vars.n = itemFacts(body.items, facts, t);
          pushFact(facts, t('tool_fact_note'), body.note, t);
          break;
        case 'ui_item_delete': {
          const ids = Array.isArray(body.ids) ? body.ids : [];
          vars.n = ids.length;
          pushFact(facts, t('tool_fact_item_ids'), ids, t);
          break;
        }
        case 'ui_theme_set': {
          const fields = ['mode', 'primary', 'contrast', 'radius', 'gap', 'font'].filter((key) => own(body, key));
          vars.n = fields.length;
          pushFact(facts, t('tool_fact_fields'), fields, t);
          break;
        }
        case 'ui_kv_get':
        case 'ui_kv_set':
          vars.key = safeText(body.key, 120);
          pushFact(facts, t('tool_fact_key'), body.key, t);
          if (name === 'ui_kv_set' && own(body, 'value')) pushFact(facts, t('tool_fact_value'), heavySummary(body.value, 'value', t), t);
          break;
        case 'ui_page_set':
          vars.name = safeText(body.name, 120);
          pushFact(facts, t('tool_fact_route'), body.name, t);
          pushFact(facts, t('tool_fact_title'), body.title, t);
          break;
        case 'ui_page_delete':
          vars.name = safeText(body.name, 120);
          pushFact(facts, t('tool_fact_route'), body.name, t);
          break;
        case 'api_probe':
          vars.path = safeText(body.path, 180);
          pushFact(facts, t('tool_fact_path'), body.path, t);
          if (body.query && typeof body.query === 'object') pushFact(facts, t('tool_fact_query'), body.query, t);
          break;
        case 'ui_revision_list':
        case 'ui_page_errors':
          if (own(body, 'limit')) pushFact(facts, t('tool_fact_limit'), body.limit, t);
          break;
        case 'ui_revision_rollback':
          vars.id = safeText(body.id, 120);
          pushFact(facts, t('tool_fact_revision'), body.id, t);
          break;
        case 'ui_template_get':
          vars.page = pageLabel(body.page, t);
          pushFact(facts, t('tool_fact_page'), vars.page, t);
          break;
        case 'ui_template_put_current':
          vars.page = pageLabel(body.page, t);
          pushFact(facts, t('tool_fact_page'), vars.page, t);
          pushFact(facts, t('tool_fact_revision'), body.expected_revision, t);
          if (own(body, 'template')) pushFact(facts, t('tool_fact_value'), heavySummary(body.template, 'template', t), t);
          break;
        case 'ui_template_publish':
          vars.id = safeText(body.id, 120);
          pushFact(facts, t('tool_fact_template'), body.id, t);
          pushFact(facts, t('tool_fact_revision'), body.expected_revision, t);
          break;
        case 'ui_template_slot_delete':
          vars.id = safeText(body.slot_id, 120);
          pushFact(facts, t('tool_fact_template'), body.id, t);
          pushFact(facts, t('tool_fact_slot'), body.slot_id, t);
          pushFact(facts, t('tool_fact_revision'), body.expected_revision, t);
          break;
        default:
          pushFact(facts, t('tool_fact_operation'), name || t('tool_title_unknown'), t);
          for (const [key, value] of Object.entries(body).slice(0, 12)) {
            if (facts.length >= 5) break;
            // 嵌套目标/变更同样属于确认范围，复用 factValue 的有界脱敏展示，不能仅藏到技术详情。
            if (isSensitiveKey(key) || HEAVY_KEY.test(key)) continue;
            pushFact(facts, safeText(key, 60), value, t);
          }
      }
      const actionKey = meta ? meta[1] : 'tool_action_unknown';
      return { action: safeText(t(actionKey, vars), ACTION_LIMIT), facts: facts.slice(0, 8) };
    }

    // Business previews pass through the same redaction boundary as facts.
    function reviewView(review, translator, fieldLabel) {
      if (!review || typeof review !== 'object') return null;
      const t = typeof translator === 'function' ? translator : makeT('en');
      const rows = []; let truncated = false;
      // 长标量清单保留有界完整值供分页查看；摘要不能冒充完整确认范围。
      const collection = (value, path) => {
        // 旧确认卡可能把目标数组保存为 JSON 文本；只归一化已知目标字段的纯字符串列表。
        if (typeof value === 'string' && /^(目标清单|targets|target_list)$/.test(path.split(' / ').at(-1)) &&
            value.length <= 1048576 && value.trimStart().startsWith('[')) {
          try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed) && parsed.every(item => typeof item === 'string' && item.trim())) value = parsed;
          } catch { /* JSON 文本无效时保留可核对的原内容。 */ }
        }
        if(!Array.isArray(value)||!value.length||value.some(v=>v!==null&&typeof v==='object'))return null;
        const items=[];let size=0,partial=false;
        for(const v of value){if(items.length>=10000){partial=true;break;}const raw=String(v??'');if(raw.length>4096)partial=true;const text=safeText(raw,4096);size+=text.length;if(size>1048576){partial=true;break;}items.push(text);}
        if(partial)truncated=true;
        return {items,total:value.length,truncated:partial};
      };
      const display = value => {
        if (value === undefined) return t('review_missing');
        const text = technicalText(value, t);
        if (text.length > 1200) truncated = true;
        return safeText(text, 1200);
      };
      const object = value => value && typeof value === 'object' && !Array.isArray(value);
      const visit = (before, after, path, depth) => {
        if (rows.length >= 24) { truncated = true; return; }
        if ((object(before) || object(after)) && (before == null || object(before)) && (after == null || object(after)) && depth < 4) {
          const keys = new Set([...Object.keys(object(before) ? before : {}), ...Object.keys(object(after) ? after : {})]);
          for (const key of keys) {
            if (rows.length >= 24) { truncated = true; break; }
            if (isSensitiveKey(key)) continue;
            const child = path ? path + ' / ' + safeText(key, 120) : safeText(key, 120);
            visit(object(before) ? before[key] : undefined, object(after) ? after[key] : undefined, child, depth + 1);
          }
          return;
        }
        const beforeCollection=collection(before,path),afterCollection=collection(after,path);
        const left=beforeCollection?t('review_collection',{n:beforeCollection.total}):display(before),right=afterCollection?t('review_collection',{n:afterCollection.total}):display(after);
        let label = path || t('review_field');
        if (typeof fieldLabel === 'function') {
          try {
            const supplied = fieldLabel(path.split(' / ').join('.'));
            if (supplied === null) return;
            if (typeof supplied === 'string' && supplied) label = safeText(supplied, 320);
          } catch { /* keep the original field path */ }
        }
        const hasCollection = !!(beforeCollection || afterCollection);
        if (left !== right || ((truncated || hasCollection) && JSON.stringify(before) !== JSON.stringify(after))) {
          const row = {label, before: left, after: right};
          if (hasCollection) Object.assign(row, {beforeCollection, afterCollection, hasBefore: before !== undefined});
          rows.push(row);
        }
        if (depth >= 4 && (object(before) || object(after))) truncated = true;
      };
      visit(review.before, review.after, '', 0);
      return {scope: safeText(review.scope, 320), blockingReason: safeText(review.blocking_reason, 600), rows, truncated, summaryOnly: review.before == null};
    }

    function toolView(call, event, translator) {
      const t = typeof translator === 'function' ? translator : makeT('zh');
      const ev = event && typeof event === 'object' ? event : {};
      const embedded = ev.tool_call && typeof ev.tool_call === 'object' ? ev.tool_call : {};
      const supplied = call && typeof call === 'object' ? call : {};
      const source = Object.assign({}, embedded, supplied);
      const name = safeText(source.name || ev.tool_name, 120);
      const meta = TOOL_META[name];
      // 标题与机器标识分离；旧记录的失败事件可能把 name 写进 title，不能覆盖可读调用标题。
      const readableTitle = value => {
        const text = safeText(value, TITLE_LIMIT).trim();
        if (!text || /^[A-Za-z][A-Za-z0-9]*(?:[_./:-][A-Za-z0-9]+)+$/.test(text) || (text === name && /^[A-Za-z_$][\w$]*$/.test(text))) return '';
        return text;
      };
      const title = meta ? t(meta[0]) : (readableTitle(ev.tool_title) || readableTitle(source.title) || t('tool_title_unknown'));
      const body = asObject(source.body);
      const projected = actionAndFacts(name, body, t);
      // 宿主已提供可读标题时，通用卡片不用内部工具标识重复充当操作说明。
      if (!meta) {
        projected.action = title;
        projected.facts = projected.facts.filter(fact => fact.label !== t('tool_fact_operation') || fact.value !== name);
      }
      // 显式展示协议优先于从请求猜测字段；所有文本仍经过统一脱敏边界。
      if (Array.isArray(source.presentation?.facts)) {
        projected.facts = [];
        for (const fact of source.presentation.facts.slice(0, 16)) {
          if (fact && typeof fact.label === 'string' && typeof fact.value === 'string' && !isSensitiveKey(fact.label)) pushFact(projected.facts, fact.label, fact.value, t);
        }
      }
      const pending = ev.type === 'confirmation_required' || ev.tool_status === 'pending';
      const summarySource = pending && source.reason ? source.reason : (ev.tool_summary || projected.action);
      // 旧框架回执使用固定英文句子；只本地化已知协议文案，不改写业务返回的任意说明。
      const frameworkSummary = {'Cancelled; not executed.':'cancelled_not_run'};
      const summary = safeText(frameworkSummary[summarySource] ? t(frameworkSummary[summarySource]) : summarySource, SUMMARY_LIMIT);
      const reason = source.reason ? safeText(source.reason, SUMMARY_LIMIT) : '';
      const requestPayload = {};
      // 展开技术详情仍能定位原始调用，即使工具没有 HTTP 路径或参数。
      if (name) requestPayload.name = name;
      if (source.method) requestPayload.method = source.method;
      if (source.path) requestPayload.path = source.path;
      if (source.query && typeof source.query === 'object' && Object.keys(source.query).length) requestPayload.query = source.query;
      if (own(source, 'body') && source.body != null) requestPayload.body = source.body;
      const request = Object.keys(requestPayload).length ? technicalText(requestPayload, t) : '';
      const result = own(ev, 'tool_result') ? technicalText(ev.tool_result, t) : '';
      const debug = own(ev, 'tool_debug') ? technicalText(ev.tool_debug, t) : '';
      return {
        title,
        action: projected.action,
        summary,
        reason,
        facts: projected.facts,
        request,
        result,
        debug,
        hasTechnical: !!(request || result || debug),
      };
    }

    // 公开操作记录的同一合并协议用于实时更新、分页与重连；不读取工具名或授权令牌。
    function operationUpdateAllowed(old, next) {
      if (!old || !old.id) return true;
      if (old.id !== next.id) return false;
      if (old.runId && old.runId === next.runId && old.sequence > 0 && next.sequence > 0 && next.sequence <= old.sequence) return false;
      if (old.updatedAt && next.updatedAt && Date.parse(next.updatedAt) < Date.parse(old.updatedAt)) return false;
      if (['success','error','cancelled'].includes(old.status) && next.status !== old.status) return false;
      return !(old.status === 'running' && next.status === 'pending' || ['accepted','unknown'].includes(old.status) && ['pending','running'].includes(next.status));
    }
    function mergeOperationRecord(previous, incoming) {
      const next = JSON.parse(JSON.stringify(incoming));
      if (!previous || !previous.id) return next;
      const old = JSON.parse(JSON.stringify(previous));
      if (old.id !== next.id) return old;
      if (!old.proposalRecorded && next.proposalRecorded) {
        old.call = next.call;old.proposalRecorded = true;old.receiptOnly = false;
      }
      if (!operationUpdateAllowed(old, next)) return old;
      if (old.status === next.status) {
        if (next.result == null) next.result = old.result;
        if (!next.summary) next.summary = old.summary;
      }
      if (old.proposalRecorded) {next.call = old.call;next.proposalRecorded = true;next.receiptOnly = false;}
      else {
        const call = {...old.call};
        for (const [key,value] of Object.entries(next.call || {})) if (call[key] == null || call[key] === '') call[key] = value;
        next.call = call;
      }
      if(!next.updatedAt)next.updatedAt=old.updatedAt;
      if(!next.runId)next.runId=old.runId;
      if(next.runId===old.runId&&!next.sequence)next.sequence=old.sequence;
      if(old.flowId)next.flowId=old.flowId;
      next.afterMessageId = old.afterMessageId;
      return next;
    }

    // 公开进度使用独立协议，不解析工具名或自然语言；未知总量不会补零或生成百分比。
    function progressView(value) {
      if(!value||typeof value!=='object'||typeof value.message!=='string'||!value.message.trim()||value.message.length>1024)return null;
      if(value.state&&!['running','queued','waiting','cooldown'].includes(value.state))return null;
      if(value.counters!==undefined&&(!Array.isArray(value.counters)||value.counters.length>8))return null;
      const counters=[];
      for(const c of value.counters||[]) {
        if(!c||typeof c.label!=='string'||!c.label.trim()||!Number.isSafeInteger(c.current)||c.current<0||c.total!=null&&(!Number.isSafeInteger(c.total)||c.total<c.current))return null;
        counters.push({label:safeText(c.label,128),unit:safeText(typeof c.unit==='string'?c.unit:'',32),current:c.current,total:c.total??null});
      }
      const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:'';
      return {message:safeText(value.message,1024),phase:safeText(typeof value.phase==='string'?value.phase:'',128),state:value.state||'',counters,waitReason:safeText(typeof value.wait_reason==='string'?value.wait_reason:'',512),retryAt:date(value.retry_at),updatedAt:date(value.updated_at)};
    }
    return { progressView, toolView, safeText, reviewView, mergeOperationRecord, operationUpdateAllowed };
  })();

  /* ---------- fmt: 数字/金额/时间格式化(AI 生成代码的标准件) ---------- */
  const fmt = {
    num(n, digits) {
      const value = Number(n);
      if (n == null || !Number.isFinite(value)) return '-';
      const parsed = digits == null ? null : Number(digits);
      const precision = parsed == null || !Number.isFinite(parsed) ? null : Math.min(20, Math.max(0, Math.floor(parsed)));
      return value.toLocaleString('en-US', {
        minimumFractionDigits: precision == null ? 0 : precision,
        maximumFractionDigits: precision == null ? 2 : precision,
      });
    },
    // money(12345) → "¥12,345.00"; money(12345, {cents:true}) 表示入参是"分"
    money(n, opts) {
      if (n == null || isNaN(n)) return '-';
      opts = opts || {};
      let v = Number(n);
      if (opts.cents) v /= 100;
      const symbol = opts.symbol != null ? opts.symbol : '¥';
      return symbol + fmt.num(v, opts.digits == null ? 2 : opts.digits);
    },
    // date(ts, 'YYYY-MM-DD HH:mm'); ts 支持 Date/时间戳/ISO 字符串
    date(ts, pattern) {
      const d = ts instanceof Date ? ts : new Date(ts);
      if (isNaN(d.getTime())) return '-';
      const p2 = (x) => String(x).padStart(2, '0');
      const map = {
        YYYY: d.getFullYear(), MM: p2(d.getMonth() + 1), DD: p2(d.getDate()),
        HH: p2(d.getHours()), mm: p2(d.getMinutes()), ss: p2(d.getSeconds()),
      };
      return String(pattern || 'YYYY-MM-DD HH:mm').replace(/YYYY|MM|DD|HH|mm|ss/g, (k) => map[k]);
    },
    // Receipt time is source time. A future clock or an old replay gets
    // its local date instead of a negative duration or an implied failure.
    progressAge(ts, T, now = Date.now()) {
      const ms = ts instanceof Date ? ts.getTime() : new Date(ts).getTime();
      if (!Number.isFinite(ms)) return '';
      const age = Math.floor((now - ms) / 1000);
      if (age < 0 || age >= 7 * 86400) return T('progress_timestamp', {time: fmt.date(ms)});
      if (age >= 86400) return T('progress_days', {n: Math.floor(age / 86400)});
      if (age >= 3600) return T('progress_hours', {n: Math.floor(age / 3600)});
      if (age >= 60) return T('progress_minutes', {n: Math.floor(age / 60)});
      return age < 5 ? T('progress_updated_now') : T('progress_updated', {n: age});
    },
    ago(ts) {
      const d = ts instanceof Date ? ts : new Date(ts);
      if (isNaN(d.getTime())) return '-';
      const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
      if (s < 60) return Math.floor(s) + ' 秒前';
      if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
      if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
      return Math.floor(s / 86400) + ' 天前';
    },
    pct(x, digits) {
      if (x == null || isNaN(x)) return '-';
      return fmt.num(Number(x) * 100, digits == null ? 1 : digits) + '%';
    },
  };

  /* ---------- util: 转义与节流(安全与性能标准件) ---------- */
  const util = {
    esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    escAttr(s) { return util.esc(s); },
    debounce(fn, ms) {
      let timer = 0;
      return function (...args) {
        clearTimeout(timer);
        timer = setTimeout(() => fn.apply(this, args), ms || 200);
      };
    },
    throttle(fn, ms) {
      let last = 0;
      let timer = 0;
      return function (...args) {
        const now = Date.now();
        const rest = (ms || 200) - (now - last);
        if (rest <= 0) {
          clearTimeout(timer);
          timer = 0;
          last = now;
          fn.apply(this, args);
          return;
        }
        clearTimeout(timer);
        timer = setTimeout(() => { timer = 0; last = Date.now(); fn.apply(this, args); }, rest);
      };
    },
  };

  /* ---------- runtime 纯函数: 多实例命名/样式与 inspect 分页 ---------- */
  const runtime = (() => {
    function createHTTPClient(request, resolveURL) {
      if (typeof request !== 'function') throw new TypeError('ihtml: HTTP request function required');
      const url = typeof resolveURL === 'function' ? resolveURL : (path) => String(path == null ? '' : path);
      const client = (path, options) => request(path, options);
      return Object.assign(client, {
        url,
        request,
        get: (path, options) => request(path, options),
        post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
        put: (path, body, options) => request(path, { ...options, method: 'PUT', body }),
        del: (path, options) => request(path, { ...options, method: 'DELETE' }),
      });
    }
    function storageHash(value) {
      value = String(value || '');
      let hash = 0x811c9dc5;
      for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      return hash.toString(36);
    }
    function storageKey(kind, base, host, user) {
      return 'ihtml.' + String(kind || '') + '.' + storageHash([base, host, user || 'anonymous'].join('\u001f'));
    }
    function migrateLegacyStorage(storage, markerKey, pairs) {
      if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') return false;
      try {
        if (storage.getItem(String(markerKey || '')) != null) return false;
        for (const pair of pairs || []) {
          const legacy = pair && String(pair.legacy || '');
          const scoped = pair && String(pair.scoped || '');
          if (!legacy || !scoped || storage.getItem(scoped) != null) continue;
          const value = storage.getItem(legacy);
          if (value != null) storage.setItem(scoped, value);
        }
        // Keep the old keys for rollback; the marker only prevents another
        // mount/user from claiming the same process-global legacy values.
        storage.setItem(String(markerKey || ''), '1');
        return true;
      } catch { return false; }
    }
    function selectPrimary(current, candidates) {
      const list = Array.from(candidates || []).filter(Boolean);
      return current && list.includes(current) ? current : list[0] || null;
    }
    function itemLifecycleRecord(registry, id, lifecycle) {
      if (!registry || typeof registry.get !== 'function') return null;
      const record = registry.get(String(id || ''));
      return record && record.lifecycle === lifecycle ? record : null;
    }
    function itemFacadeExpression(apiExpression, id, lifecycle) {
      return '(' + String(apiExpression || 'null') + ').__itemFacade(' +
        JSON.stringify(String(id || '')) + ',' + JSON.stringify(lifecycle) + ')';
    }
    function normalizeMountOptions(opts, href, standalone) {
      if (opts == null) opts = {};
      if (typeof opts !== 'object') throw new TypeError('ihtml.mount: options must be an object');
      const out = { ...opts };
      const base = out.base ? new URL(String(out.base), String(href || '')) : new URL('.', String(href || ''));
      if (base.protocol !== 'http:' && base.protocol !== 'https:') {
        throw new TypeError('ihtml.mount: base must use http: or https:');
      }
      if (base.username || base.password) {
        throw new TypeError('ihtml.mount: base must not contain credentials');
      }
      // API paths are always resolved below a directory. A query/hash on the
      // configured base is page state, not part of that directory.
      base.search = '';
      base.hash = '';
      if (!base.pathname.endsWith('/')) base.pathname += '/';
      out.base = base.href;
      if (!standalone) out.params = new URLSearchParams(out.params || {});
      if (out.storageKey != null) out.storageKey = String(out.storageKey);
      if (out.scriptNonce != null) out.scriptNonce = String(out.scriptNonce).trim();
      if (Array.isArray(out.messageOrigins)) out.messageOrigins = out.messageOrigins.slice();
      out.routing = out.routing || (standalone ? 'hash' : 'memory');
      if (out.routing !== 'memory' && out.routing !== 'hash') {
        throw new TypeError('ihtml.mount: routing must be "memory" or "hash"');
      }
      return out;
    }
    function applyScriptNonce(script, nonce) {
      if (!script) return script;
      const value = String(nonce || '').trim();
      if (value) script.nonce = value;
      return script;
    }
    function scopeCSS(css, standalone, scopeStyles, instanceKey) {
      css = String(css || '');
      if (standalone || scopeStyles === false) return css;
      return '@scope (.ihtml-root[data-ihtml-instance="' + String(instanceKey || '') + '"]) {\n' + css + '\n}';
    }
    function inspectRange(total, offset, limit, legacy) {
      total = Math.max(0, Math.floor(Number(total) || 0));
      if (legacy === true) {
        const legacyLimit = 200;
        const end = Math.min(total, legacyLimit);
        return { total, offset: 0, limit: legacyLimit, end, nextOffset: end < total ? end : 0, truncated: end < total };
      }
      offset = Math.max(0, Math.min(total, Math.floor(Number(offset) || 0)));
      limit = Math.max(1, Math.min(20, Math.floor(Number(limit) || 20)));
      const end = Math.min(total, offset + limit);
      return { total, offset, limit, end, nextOffset: end < total ? end : 0, truncated: end < total };
    }

    // 仅用于判断能否安全地在 ES module 顶层注入词法 ihtml 变量。
    // 它不改写源码；字符串/模板/注释先被遮掉，块/函数内部的词法
    // shadow 不会误伤模块顶层绑定。var 在裸块中仍会提升到模块作用域，
    // 因此对嵌套 var 保持保守判断。
    function unicodeIdentifierEscape(code, index) {
      if (code[index] !== '\\' || code[index + 1] !== 'u') return null;
      if (code[index + 2] === '{') {
        let end = index + 3;
        while (end < code.length && end < index + 9 && /[0-9A-Fa-f]/.test(code[end])) end++;
        if (end === index + 3 || code[end] !== '}') return null;
        const point = Number.parseInt(code.slice(index + 3, end), 16);
        if (!Number.isFinite(point) || point > 0x10ffff) return null;
        return { end: end + 1, value: String.fromCodePoint(point) };
      }
      const hex = code.slice(index + 2, index + 6);
      if (!/^[0-9A-Fa-f]{4}$/.test(hex)) return null;
      return { end: index + 6, value: String.fromCharCode(Number.parseInt(hex, 16)) };
    }
    function identifierAt(code, start) {
      let index = start;
      let decoded = '';
      let first = true;
      while (index < code.length) {
        const escape = unicodeIdentifierEscape(code, index);
        if (escape) {
          const valid = first ? /[A-Za-z_$]/.test(escape.value) : /[A-Za-z0-9_$]/.test(escape.value);
          if (!valid) break;
          decoded += escape.value;
          index = escape.end;
          first = false;
          continue;
        }
        const ch = code[index];
        const valid = first ? /[A-Za-z_$]/.test(ch) : /[A-Za-z0-9_$]/.test(ch);
        if (!valid) break;
        decoded += ch;
        index++;
        first = false;
      }
      return index > start ? { end: index, decoded } : null;
    }
    function maskJSLiterals(code) {
      code = String(code || '');
      let out = '';
      let state = 'code';
      let quote = '';
      let escaped = false;
      let regexClass = false;
      let canStartRegex = true;
      let pendingControl = '';
      const parenKinds = [];
      const braceKinds = [];
      let lastToken = 'start';
      let pendingClass = false;
      let labelCandidate = false;
      const regexPrefixWords = new Set([
        'await', 'break', 'case', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'in', 'instanceof', 'new',
        'of', 'return', 'throw', 'typeof', 'void', 'yield',
      ]);
      const controlWords = new Set(['catch', 'for', 'if', 'switch', 'while', 'with']);
      for (let i = 0; i < code.length; i++) {
        const ch = code[i];
        const next = code[i + 1] || '';
        if (state === 'line') {
          if (ch === '\n' || ch === '\r') { state = 'code'; out += ch; }
          else out += ' ';
          continue;
        }
        if (state === 'block') {
          if (ch === '*' && next === '/') { out += '  '; i++; state = 'code'; }
          else out += ch === '\n' || ch === '\r' ? ch : ' ';
          continue;
        }
        if (state === 'literal') {
          if (escaped) { escaped = false; out += ch === '\n' || ch === '\r' ? ch : ' '; continue; }
          if (ch === '\\') { escaped = true; out += ' '; continue; }
          if (ch === quote) { state = 'code'; quote = ''; canStartRegex = false; lastToken = 'operand'; out += ' '; }
          else out += ch === '\n' || ch === '\r' ? ch : ' ';
          continue;
        }
        if (state === 'regex') {
          if (ch === '\n' || ch === '\r') {
            state = 'code';
            regexClass = false;
            canStartRegex = true;
            out += ch;
            continue;
          }
          if (escaped) { escaped = false; out += ' '; continue; }
          if (ch === '\\') { escaped = true; out += ' '; continue; }
          if (ch === '[') { regexClass = true; out += ' '; continue; }
          if (ch === ']' && regexClass) { regexClass = false; out += ' '; continue; }
          if (ch === '/' && !regexClass) {
            state = 'code';
            canStartRegex = false;
            lastToken = 'operand';
            out += ' ';
            while (i + 1 < code.length && /[A-Za-z]/.test(code[i + 1])) { out += ' '; i++; }
            continue;
          }
          out += ' ';
          continue;
        }
        if (ch === '/' && next === '/') { out += '  '; i++; state = 'line'; continue; }
        if (ch === '/' && next === '*') { out += '  '; i++; state = 'block'; continue; }
        if (ch === '/' && canStartRegex) {
          state = 'regex';
          regexClass = false;
          escaped = false;
          pendingControl = '';
          out += ' ';
          continue;
        }
        if (ch === '/') {
          out += ch;
          if (next === '=') { out += next; i++; }
          canStartRegex = true;
          pendingControl = '';
          lastToken = '/';
          continue;
        }
        if (ch === '\'' || ch === '"' || ch === '`') {
          state = 'literal'; quote = ch; escaped = false; pendingControl = ''; labelCandidate = false; out += '__ihtmlString__'; continue;
        }
        if (/\s/.test(ch)) { out += ch; continue; }
        const identifier = identifierAt(code, i);
        if (identifier) {
          out += identifier.decoded;
          i = identifier.end - 1;
          labelCandidate = lastToken === 'start' || lastToken === ';' || lastToken === '}block' ||
            lastToken === 'control)' || lastToken === 'label:' ||
            (lastToken === '{' && braceKinds[braceKinds.length - 1] === 'block');
          if (controlWords.has(identifier.decoded)) pendingControl = identifier.decoded;
          else pendingControl = '';
          if (identifier.decoded === 'class') pendingClass = true;
          canStartRegex = regexPrefixWords.has(identifier.decoded) || controlWords.has(identifier.decoded);
          lastToken = identifier.decoded;
          continue;
        }
        if (/[0-9]/.test(ch)) {
          let end = i + 1;
          while (end < code.length && /[A-Za-z0-9_.]/.test(code[end])) end++;
          out += code.slice(i, end);
          i = end - 1;
          canStartRegex = false;
          pendingControl = '';
          labelCandidate = false;
          lastToken = 'operand';
          continue;
        }
        if (ch === '(') {
          labelCandidate = false;
          parenKinds.push(pendingControl ? 'control' : 'normal');
          pendingControl = '';
          canStartRegex = true;
          lastToken = '(';
        } else if (ch === ')') {
          labelCandidate = false;
          const kind = parenKinds.pop();
          canStartRegex = kind === 'control';
          pendingControl = '';
          lastToken = kind === 'control' ? 'control)' : ')';
        } else if (ch === '{') {
          labelCandidate = false;
          const classBody = pendingClass && parenKinds.length === 0;
          const block = classBody || lastToken === 'start' || lastToken === ';' || lastToken === 'control)' || lastToken === ')' ||
            lastToken === '=>' || lastToken === 'else' || lastToken === 'do' || lastToken === 'try' || lastToken === 'finally' ||
            lastToken === '}block' || lastToken === 'label:';
          if (classBody) pendingClass = false;
          braceKinds.push(block ? 'block' : 'object');
          pendingControl = '';
          canStartRegex = true;
          lastToken = '{';
        } else if (ch === '}') {
          labelCandidate = false;
          const kind = braceKinds.pop();
          pendingControl = '';
          canStartRegex = kind === 'block';
          lastToken = kind === 'block' ? '}block' : '}object';
        } else if (ch === '=' && next === '>') {
          labelCandidate = false;
          out += ch;
          i++;
          pendingControl = '';
          canStartRegex = true;
          lastToken = '=>';
          out += next;
          continue;
        } else {
          pendingControl = '';
          const labelColon = ch === ':' && labelCandidate;
          labelCandidate = false;
          if (ch === ']' || ch === '.') canStartRegex = false;
          else if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
            out += ch;
            i++;
            canStartRegex = false;
          } else canStartRegex = true;
          lastToken = labelColon ? 'label:' : ch;
        }
        out += ch;
      }
      return out;
    }
    function hasIHTMLBinding(code) {
      const masked = maskJSLiterals(code);
      const tokens = masked.match(/[A-Za-z_$][\w$]*|=>|\.\.\.|[{}()[\],;=:.\-*]/g) || [];

      const closeForOpen = new Map();
      const controlParens = new Set();
      const parenStack = [];
      const controls = new Set(['catch', 'for', 'if', 'switch', 'while', 'with']);
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i] === '(') {
          const previous = tokens[i - 1];
          const control = controls.has(previous) || (previous === 'await' && tokens[i - 2] === 'for');
          parenStack.push({ index: i, control });
        } else if (tokens[i] === ')') {
          const open = parenStack.pop();
          if (!open) continue;
          closeForOpen.set(open.index, i);
          if (open.control) controlParens.add(i);
        }
      }

      // A var conflicts with the injected module binding only in the module's
      // own var-scope. Mark function/method/class bodies as barriers while
      // leaving ordinary blocks transparent (var inside them still hoists).
      const barrierBraces = new Set();
      const keywordActsAsProperty = (index) => {
        const previous = tokens[index - 1];
        const next = tokens[index + 1];
        // Reserved words are valid IdentifierName property keys. Treating
        // `obj.class`, `{ class: 1 }`, or `{ function() {} }` as declaration
        // keywords can incorrectly turn a later ordinary block into a
        // function/class barrier and miss its module-scoped `var ihtml`.
        if (previous === '.' || next === ':') return true;
        if (next !== '(' && next !== '=' && next !== ';') return false;
        if (previous === '{' || previous === '}' || previous === ';') return true;
        if (previous === ',') {
          let depth = 0;
          for (let i = index - 1; i >= 0; i--) {
            if (tokens[i] === '}' || tokens[i] === ')' || tokens[i] === ']') depth++;
            else if (tokens[i] === '{' || tokens[i] === '(' || tokens[i] === '[') {
              if (depth) depth--;
              else return tokens[i] === '{';
            }
          }
        }
        if (previous === 'static' || previous === 'get' || previous === 'set') return true;
        if (previous === 'async') {
          const beforeAsync = tokens[index - 2];
          return beforeAsync === '{' || beforeAsync === '}' || beforeAsync === ';' || beforeAsync === ',';
        }
        return false;
      };
      const nextBodyAfterFunction = (start) => {
        let open = start + 1;
        if (tokens[open] === '*') open++;
        if (tokens[open] && !['('].includes(tokens[open])) open++;
        while (open < tokens.length && tokens[open] !== '(') open++;
        const close = closeForOpen.get(open);
        if (close != null && tokens[close + 1] === '{') barrierBraces.add(close + 1);
      };
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i] === 'function' && !keywordActsAsProperty(i)) nextBodyAfterFunction(i);
        if (tokens[i] === '=>' && tokens[i + 1] === '{') barrierBraces.add(i + 1);
        if (tokens[i] === 'class' && !keywordActsAsProperty(i)) {
          let parens = 0;
          let brackets = 0;
          for (let j = i + 1; j < tokens.length; j++) {
            if (tokens[j] === '(') parens++;
            else if (tokens[j] === ')') parens = Math.max(0, parens - 1);
            else if (tokens[j] === '[') brackets++;
            else if (tokens[j] === ']') brackets = Math.max(0, brackets - 1);
            else if (tokens[j] === '{' && parens === 0 && brackets === 0) { barrierBraces.add(j); break; }
          }
        }
      }
      const preliminaryBraces = [];
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i] === ')' && tokens[i + 1] === '{' && !controlParens.has(i) &&
            preliminaryBraces[preliminaryBraces.length - 1] === 'object') {
          // Method syntax is only valid while the nearest enclosing grammar
          // context is an object literal. `foo()\n{ var ihtml }` is instead a
          // call followed by an ordinary block, whose var still hoists.
          barrierBraces.add(i + 1);
        }
        if (tokens[i] === '{') {
          let kind = 'object';
          const previous = tokens[i - 1];
          if (barrierBraces.has(i)) kind = 'barrier';
          else if (i === 0 || controlParens.has(i - 1) ||
              [';', 'else', 'do', 'try', 'finally'].includes(previous) || previous === '}') kind = 'block';
          preliminaryBraces.push(kind);
        } else if (tokens[i] === '}') preliminaryBraces.pop();
      }

      const scopes = [];
      let braces = 0;
      let parens = 0;
      let barriers = 0;
      const braceStack = [];
      for (let i = 0; i < tokens.length; i++) {
        scopes.push({ braces, parens, barriers });
        if (tokens[i] === '{') {
          const barrier = barrierBraces.has(i);
          braceStack.push(barrier);
          braces++;
          if (barrier) barriers++;
        } else if (tokens[i] === '}') {
          const barrier = braceStack.pop();
          braces = Math.max(0, braces - 1);
          if (barrier) barriers = Math.max(0, barriers - 1);
        }
        else if (tokens[i] === '(') parens++;
        else if (tokens[i] === ')') parens = Math.max(0, parens - 1);
      }

      const matching = { '(': ')', '[': ']', '{': '}' };
      const skipBalanced = (start) => {
        const close = matching[tokens[start]];
        if (!close) return start + 1;
        const stack = [close];
        let index = start + 1;
        while (index < tokens.length && stack.length) {
          const token = tokens[index++];
          if (matching[token]) stack.push(matching[token]);
          else if (token === stack[stack.length - 1]) stack.pop();
        }
        return index;
      };
      const skipExpression = (start, stops) => {
        const stack = [];
        let index = start;
        while (index < tokens.length) {
          const token = tokens[index];
          if (!stack.length && stops.has(token)) break;
          if (matching[token]) stack.push(matching[token]);
          else if (stack.length && token === stack[stack.length - 1]) stack.pop();
          index++;
        }
        return index;
      };
      const parseBindingPattern = (start) => {
        let index = start;
        if (tokens[index] === '...') index++;
        const first = tokens[index];
        if (first !== '{' && first !== '[') {
          return { binds: first === 'ihtml', end: first ? index + 1 : index };
        }
        const close = first === '{' ? '}' : ']';
        index++;
        while (index < tokens.length && tokens[index] !== close) {
          if (tokens[index] === ',') { index++; continue; }
          if (tokens[index] === '...') {
            const rest = parseBindingPattern(index + 1);
            if (rest.binds) return rest;
            index = rest.end;
          } else if (first === '[') {
            const item = parseBindingPattern(index);
            if (item.binds) return item;
            index = item.end;
          } else if (tokens[index] === '[') {
            index = skipBalanced(index);
            if (tokens[index] === ':') index++;
            const value = parseBindingPattern(index);
            if (value.binds) return value;
            index = value.end;
          } else if (tokens[index] === ':') {
            // A string/numeric property key is masked/omitted by the lexer.
            const value = parseBindingPattern(index + 1);
            if (value.binds) return value;
            index = value.end;
          } else {
            const key = tokens[index++];
            if (tokens[index] === ':') {
              const value = parseBindingPattern(index + 1);
              if (value.binds) return value;
              index = value.end;
            } else if (key === 'ihtml') return { binds: true, end: index };
          }
          if (tokens[index] === '=') index = skipExpression(index + 1, new Set([',', close]));
          while (index < tokens.length && tokens[index] !== ',' && tokens[index] !== close) index++;
        }
        return { binds: false, end: tokens[index] === close ? index + 1 : index };
      };
      const variableDeclarationBinds = (start) => {
        let index = start + 1;
        while (index < tokens.length) {
          const pattern = parseBindingPattern(index);
          if (pattern.binds) return true;
          if (pattern.end <= index) return false;
          index = pattern.end;
          if (tokens[index] === '=') {
            index = skipExpression(index + 1, new Set([',', ';', 'in', 'of', ')']));
          }
          if (tokens[index] !== ',') return false;
          index++;
        }
        return false;
      };
      const importBinds = (start) => {
        let index = start + 1;
        if (tokens[index] === '(' || tokens[index] === '.' || tokens[index] === ';' || tokens[index] == null) return false;
        if (tokens[index] !== '{' && tokens[index] !== '*') {
          if (tokens[index] === 'ihtml') return true;
          index++;
          if (tokens[index] === ',') index++;
          else return false;
        }
        if (tokens[index] === '*') return tokens[index + 1] === 'as' && tokens[index + 2] === 'ihtml';
        if (tokens[index] !== '{') return false;
        index++;
        while (index < tokens.length && tokens[index] !== '}') {
          if (tokens[index] === ',') { index++; continue; }
          const imported = tokens[index++];
          let local = imported;
          if (tokens[index] === 'as') { local = tokens[index + 1]; index += 2; }
          if (local === 'ihtml') return true;
          while (index < tokens.length && tokens[index] !== ',' && tokens[index] !== '}') index++;
        }
        return false;
      };
      const expressionDeclarationContext = (index) => {
        let previous = tokens[index - 1];
        let before = tokens[index - 2];
        if (previous === 'async') { previous = before; before = tokens[index - 3]; }
        return new Set(['=', '(', '[', ',', ':', '=>', 'return', 'throw', 'case', 'new', 'void', 'typeof', 'delete', 'yield', 'await', '+', '-', '*', '/']).has(previous);
      };

      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const topLevel = scopes[i].braces === 0 && scopes[i].parens === 0;
        if (token === 'function' || token === 'class') {
          if (!topLevel || expressionDeclarationContext(i)) continue;
          let j = i + 1;
          if (token === 'function' && tokens[j] === '*') j++;
          if (tokens[j] === 'ihtml') return true;
          continue;
        }
        if (token === 'import' && tokens[i + 1] !== '(' && tokens[i + 1] !== '.') {
          if (!topLevel) continue;
          if (importBinds(i)) return true;
          continue;
        }
        if (token !== 'const' && token !== 'let' && token !== 'var') continue;
        // const/let 只有模块顶层才与注入声明冲突；var 即使位于裸块中
        // 也可能提升到模块作用域，所以保持保守。for(let ...) 有自己的
        // 词法作用域，不应被当作顶层声明。
        if (token === 'var' ? scopes[i].barriers > 0 : !topLevel) continue;
        if (variableDeclarationBinds(i)) return true;
      }
      return false;
    }
    function classicItemScript(code, apiExpression, itemId, privateName) {
      code = String(code || '');
      apiExpression = String(apiExpression || 'null');
      privateName = /^[A-Za-z_$][\w$]*$/.test(String(privateName || '')) ? String(privateName) : '__ihtmlInstanceAPI';
      if (privateName === 'ihtml') privateName = '__ihtmlInstanceAPI';
      // Classic Item 源码位于内部块中，因此自己的 const/let/class/function
      // ihtml 可以自然 shadow；外层始终把当前实例作为 ihtml 形参注入。
      // 报错捕获留在外层，避免源码里的 var ihtml 覆盖错误上报对象。
      return '(function(' + privateName + '){try{(function(ihtml){\n{\n' + code +
        '\n}\n})(' + privateName + ');}catch(__e){' + privateName + '.errors.report(' + JSON.stringify(String(itemId || '')) +
        ', __e && __e.message || __e, __e && __e.stack);}})(' + apiExpression + ');';
    }
    function moduleItemScript(code, apiExpression) {
      code = String(code || '');
      if (hasIHTMLBinding(code)) return code;
      return 'const ihtml = ' + String(apiExpression || 'null') + ';\n' + code;
    }
    function rectVisible(rect, viewport, clips) {
      if (!rect || !(rect.right > rect.left) || !(rect.bottom > rect.top)) return false;
      let left = rect.left; let right = rect.right; let top = rect.top; let bottom = rect.bottom;
      const apply = (clip) => {
        if (!clip) return;
        if (clip.clipX !== false) { left = Math.max(left, clip.left); right = Math.min(right, clip.right); }
        if (clip.clipY !== false) { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom); }
      };
      apply({ left: 0, top: 0, right: Number(viewport && viewport.width) || 0, bottom: Number(viewport && viewport.height) || 0 });
      for (const clip of clips || []) apply(clip);
      return right > left && bottom > top;
    }
    return Object.freeze({
      createHTTPClient, storageHash, storageKey, migrateLegacyStorage, selectPrimary, itemLifecycleRecord, itemFacadeExpression, normalizeMountOptions, applyScriptNonce, scopeCSS, inspectRange,
      hasIHTMLBinding, classicItemScript, moduleItemScript, rectVisible,
    });
  })();

  // Normalize display data from the task host. No action can be inferred
  // from progress text or an unversioned row.
  const chatJobs = (() => {
    const supported = new Set(['pause', 'resume', 'cancel', 'retry']);
    const identifier = value => (typeof value === 'string' && value.trim().length > 0) || Number.isSafeInteger(value);
    function download(value, origin) {
      if (typeof value !== 'string' || !value.trim()) return '';
      try {
        const url = new URL(value, origin);
        if (url.origin === origin && /^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
      } catch { /* An invalid export URL must not hide the task list. */ }
      return '';
    }
    function page(result, origin) {
      if (!Array.isArray(result?.items)) throw new TypeError('ihtml: invalid task page');
      const ids = new Set();
      const items = result.items.map(item => {
        if (!identifier(item?.id) || ids.has(item.id)) throw new TypeError('ihtml: expected unique task IDs');
        ids.add(item.id);
        const actions = identifier(item.version) && Array.isArray(item.actions)
          ? [...new Set(item.actions.filter(action => supported.has(action)))] : [];
        const total = Number.isFinite(item.total) && item.total > 0 ? item.total : 0;
        return {
          id:item.id, version:item.version, title:String(item.title ?? ''), summary:String(item.summary ?? ''),
          total, done:Number.isFinite(item.done) ? Math.min(total, Math.max(0, item.done)) : 0,
          actions, download:download(item.download, origin),
          ...(identifier(item.version) && ['details','review'].includes(item.open) ? {open:item.open} : {}),
          ...(item.progress ? {progress:chatTrace.progressView(item.progress)} : {}),
        };
      });
      return {items, cursor:identifier(result.cursor) ? result.cursor : ''};
    }
    return Object.freeze({page});
  })();

  // 只保护输入法确认所在的按键周期，不能用固定延时吞掉用户下一次独立回车。
  const chatComposer = {
    create() {
      let composing = false, committing = false, clearCommit = null;
      const releaseCommit = () => {
        committing = false;
        clearTimeout(clearCommit); clearCommit = null;
      };
      return {
        start() { releaseCommit(); composing = true; },
        end() {
          composing = false; committing = true;
          // Safari 可能先结束组词再派发确认键；释放按键或本轮事件结束即解除保护。
          clearTimeout(clearCommit);
          clearCommit = setTimeout(releaseCommit, 0);
        },
        release(ev) { if (ev.key === 'Enter' || ev.keyCode === 229) releaseCommit(); },
        blur() { composing = false; releaseCommit(); },
        active(ev) { return composing || ev.isComposing || ev.keyCode === 229; },
        shouldSend(ev) {
          return ev.key === 'Enter' && !ev.defaultPrevented && !ev.repeat &&
            !ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey &&
            !this.active(ev) && !committing;
        },
      };
    },
  };

  window.__ihtmlLib = { makeT, fmt, util, chatAgent, chatTrace, chatContent, chatComposer, chatJobs, runtime };
})();
