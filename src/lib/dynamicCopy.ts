import { registerUiPatterns, registerUiTranslations, translateInlineDate } from './i18n';
import { getLocalizedRole } from './localeLabels';
import { registerServerMessages } from './userFacingMessage';

/**
 * Chinese for sentences with a name, number or date in them, and for labels
 * that come from data. Loaded with the pages through pageCopy.ts.
 */
registerUiPatterns([
  [/^Switched to (day|night) mode\.$/, mode => `已切换至${mode === 'day' ? '日间' : '夜间'}模式。`],
  [/^Delivery "(.+)" already has work, so its service and quantity must stay\. Lower the quantity only for deliveries not started\.$/, name => `交付物“${name}”已有工作，因此其服务和数量不能更改。只能减少尚未开始的交付物。`],
  [/^"(.+)" already has workflow tasks this month, so its task workflow must stay\.$/, name => `“${name}”本月已有工作流任务，因此其工作流不能更改。`],
  [/^Unable to approve: (.+)\. Try them again one at a time\.$/, names => `无法批准：${names}。请逐个重试。`],
  [/^Delete "(.+)"\? (\d+) members? will revert to their base role\.$/, (name, count) => `确定删除“${name}”？${count} 位成员将恢复为基础角色。`],
  [/^(.+) · date range moved$/, title => `${title} · 日期已移动`],
  [/^(.+) · start date adjusted$/, title => `${title} · 开始日期已调整`],
  [/^(.+) · due date adjusted$/, title => `${title} · 截止日期已调整`],
  [/^This custom role can only be assigned to (.+) accounts$/, role => `此自定义角色只能分配给${getLocalizedRole(role, 'zh')}账号。`],
  [/^Manage your login details and review (.+) account access\.$/, company => `管理您的登录信息，并查看${company === 'your company' ? '贵公司' : ` ${company} `}的账号权限。`],
  [/^Not saved: you don't have permission to change (.+)\. Refresh to see the saved version\.$/, names => `未保存：您没有权限更改${names === 'this record' ? '此记录' : `“${names}”`}。请刷新查看已保存的版本。`],
  [/^Carried forward from (.+) – (.+)\.$/, (start, end) => `由 ${translateInlineDate(start)} – ${translateInlineDate(end)} 转入。`],
  [/^Supabase mode is selected but missing (.+)\.$/, missing => `已选择 Supabase 模式，但缺少 ${missing}。`],
  [/^AiTask sync protocol mismatch: .+$/, () => 'AiTask 已更新，请刷新页面后继续。'],
]);

registerUiTranslations({
  'Select Growth Plan, duplicate it, then adjust quantity, platform or price for this client only.': '选择 Growth Plan 并复制，然后仅为此客户调整数量、平台或价格。',
  Design: '设计', 'Social Media': '社交媒体', Video: '视频', 'Short Video': '短视频', Ads: '广告', Branding: '品牌设计',
  Standard: '标准', Rejected: '已拒绝', Finance: '财务', Approval: '审批', Delivery: '交付', Daily: '每天', Weekly: '每周',
  'Service plans': '服务方案', Independent: '独立任务',
  'Workspace session changed.': '登录账号已更改，请刷新页面。',
  'Unable to load tutorial feedback.': '无法加载教程反馈，请重试。',
  'Unable to attach the uploaded file. The uploaded file was kept and could not be removed automatically.': '无法附加已上传的文件。文件已保留，未能自动移除。',
  'Using local mock storage.': '正在使用本地示例数据。',
  'This deployed build is still using local browser storage. Set Supabase environment variables in Vercel and redeploy.': '此线上版本仍在使用浏览器本地存储。请在 Vercel 设置 Supabase 环境变量后重新部署。',
  'Secure Supabase command sync is enabled.': '已启用 Supabase 安全同步。',
  'Review your profile, your access and whether your work is saved.': '查看您的个人资料、权限以及工作是否已保存。',
  service: '项服务', 'linked task': '个关联任务', 'historical completed task': '个历史已完成任务', 'historical completed tasks': '个历史已完成任务',
  'Track your company work, review deliverables, and share feedback.': '跟踪贵公司的工作、审阅交付物并分享反馈。',
  'This member can no longer sign in, but could not be removed. Try removing them again.': '此成员已无法登录，但尚未移除。请再次尝试移除。',
  'Asia/Kuala Lumpur': '马来西亚时间', 'Manage months and deliverables': '管理月份与交付物',
  Yesterday: '昨天', Earlier: '更早', Assignments: '任务分配', Deadlines: '截止日期', Reviews: '审核', Feedback: '反馈', 'Status updates': '状态更新',
  // Months were called cycles before; these read in the current wording.
  'Choose a deliverable from this client and month.': '请选择属于此客户和月份的交付物。',
  'The task and deliverable must belong to the same client and month.': '任务和交付物必须属于同一客户和月份。',
  'Choose an output file from this task and month.': '请选择属于此任务和月份的产出文件。',
  'Month not found. Refresh to see the latest months.': '未找到该月份，请刷新查看最新月份。',
  'A package can create at most 400 deliverables a month.': '每个配套每月最多可生成 400 个交付物。',
  'A plan can create at most 400 deliverables a month.': '每个方案每月最多可生成 400 个交付物。',
  'The billing date changed. Refresh and check the next month before scheduling.': '结算日期已更改。请刷新并查看下个月后再安排。',
  'You do not have permission to manage months.': '您没有管理月份的权限。',
  'The task or the month you chose is no longer available. Refresh and try again.': '所选任务或月份已不可用，请刷新后重试。',
  'Only the project team can move work into a new month.': '只有项目团队可以将工作转入新月份。',
  'The task and the new month must belong to the same client.': '任务和新月份必须属于同一客户。',
  'Choose a later month to move this work to.': '请选择更晚的月份来转入此工作。',
  'Cancelled months cannot receive work.': '已取消的月份不能转入工作。',
  'The deliverable is not part of the month you chose.': '该交付物不属于所选月份。',
  'You cannot comment on this month.': '您无法评论此月份。',
  'You do not have access to this month.': '您无权访问此月份。',
  'Existing packages or plans already use this workflow, so it cannot be deleted. Turn it off instead.': '已有配套或方案使用此工作流，无法删除，请改为停用。',
  'This service item has no task workflow.': '此服务项目没有任务工作流。',
  'File sharing is unavailable in this workspace. Ask your workspace administrator to enable it.': '此工作区无法共享文件，请让工作区管理员启用。',
  'These task details are set by the workflow and cannot be edited.': '这些任务内容由工作流决定，不能编辑。',
});

registerServerMessages({
  'Choose a deliverable from this client and cycle.': 'Choose a deliverable from this client and month.',
  'The task and deliverable must belong to the same client and cycle.': 'The task and deliverable must belong to the same client and month.',
  'Choose an output file belonging to this task and cycle.': 'Choose an output file from this task and month.',
  'Cycle not found.': 'Month not found. Refresh to see the latest months.',
  'A package can generate at most 400 deliverables per cycle.': 'A package can create at most 400 deliverables a month.',
  'A plan can generate at most 400 deliverables per cycle.': 'A plan can create at most 400 deliverables a month.',
  'The billing date changed. Refresh and review the next cycle before scheduling.': 'The billing date changed. Refresh and check the next month before scheduling.',
  'You do not have permission to manage service cycles.': 'You do not have permission to manage months.',
  'The source task or target cycle is no longer available.': 'The task or the month you chose is no longer available. Refresh and try again.',
  'Only authorised internal users can carry work into a new cycle.': 'Only the project team can move work into a new month.',
  'The source task and target cycle must belong to the same client.': 'The task and the new month must belong to the same client.',
  'Choose a later service cycle for carry-forward.': 'Choose a later month to move this work to.',
  'Cancelled cycles cannot receive carried work.': 'Cancelled months cannot receive work.',
  'The target deliverable is not part of the selected cycle.': 'The deliverable is not part of the month you chose.',
  'You cannot comment on this cycle.': 'You cannot comment on this month.',
  'You do not have access to this cycle.': 'You do not have access to this month.',
  'This workflow is frozen into existing packages or plans. Deactivate it instead of deleting.': 'Existing packages or plans already use this workflow, so it cannot be deleted. Turn it off instead.',
  'This service item has no frozen task workflow.': 'This service item has no task workflow.',
  'Workflow identity and review records cannot be edited directly.': 'These task details are set by the workflow and cannot be edited.',
});
