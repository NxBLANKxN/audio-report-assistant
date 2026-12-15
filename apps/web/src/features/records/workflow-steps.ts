export const workflowSteps = ['建立紀錄', '音訊來源', '確認逐字稿', '選擇範本', '編輯報告', '匯出報告'] as const
export function stepLabel(step: number) { return workflowSteps[step - 1] ?? '尚未開始' }
