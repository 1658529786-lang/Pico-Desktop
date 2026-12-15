// This is the only editable environment surface. No executable options (NODE_OPTIONS, etc.).
export const modules = [
  ['gitlab', 'GitLab 与 Claude Code', '团队知识库、前后端仓库同步和 CC 交接'],
  ['android', 'Android', 'ADB 设备发现、Appium 原生连接与 WebView'],
  ['ios', 'iPhone', 'USB 设备发现、Web 检查器、WDA'],
  ['web', 'H5 与运营 Web', 'Playwright、后台账号与患者会话'],
  ['mini', '微信小程序', 'Minium 与已登录的开发者工具'],
  ['source', '源码核对', '本机代码库、Java 和白盒执行器'],
  ['data', '数据与知识', 'Obsidian、测试数据池、DMS 与附件'],
  ['service', '提测服务与 PMS', '本地队列、部署记录、缺陷系统'],
  ['llm', 'OneAI 探索', '探索测试与模型设置'],
];
export const groups = Object.fromEntries(modules.map(([key, label]) => [key, label]));
export const fields = {
  gitlab: [
    ['GITLAB_PAT', '个人访问令牌', 'secret', 'read_api 和 read_repository'],
  ],
  android: [
    ['TEST_ANDROID_UDID', '默认设备序列号', 'secret', '多台手机连接时指定'],
    ['ANDROID_HOME', 'Android SDK', 'folder', '选择包含 platform-tools 的目录'],
    ['JAVA_HOME', 'Java 开发工具包', 'folder', '内置 OpenJDK 17'],
    ['APPIUM_MCP_NODE_MODULES', 'Appium MCP 模块', 'folder', '内置 Appium MCP 与驱动'],
  ],
  ios: [
    ['TEST_IPHONE_UDID', 'iPhone UDID', 'secret', '指定测试机，单设备可自动发现'],
    ['TEST_IOS_VERSION', 'iOS 版本', 'text', '按实机填写'],
    ['IOS_WEBVIEW_CDP_URL', 'WebView 调试地址', 'url', 'http://127.0.0.1:9231'],
    ['IOS_WEBVIEW_APP_NAME', '被测应用名称'],
    ['HOSPITAL_IOS_GO_IOS', 'go-ios 程序', 'file', '内置 ios.exe'],
    ['HOSPITAL_IOS_INSPECTOR_PYTHON', 'Web 检查器 Python', 'file', '内置 pymobiledevice3'],
  ],
  web: [
    ['QA_BROWSER_EXECUTABLE', 'Chrome 或 Chromium', 'file', '自动发现本机浏览器'],
    ['HOSPITAL_QA_MANAGE_USERNAME', 'QA 运营账号', 'secret'],
    ['HOSPITAL_QA_MANAGE_PASSWORD', 'QA 运营密码', 'secret'],
    ['HOSPITAL_HN_QA_MANAGE_USERNAME', '海南运营账号', 'secret'],
    ['HOSPITAL_HN_QA_MANAGE_PASSWORD', '海南运营密码', 'secret'],
    ['HOSPITAL_HN_QA_MANAGE_STORAGE_STATE', '海南运营登录态', 'file'],
    ['HOSPITAL_HN_QA_MANAGE_INTERACTIVE', '运营端交互登录', 'flag'],
    ['HOSPITAL_HN_QA_MANAGE_PASSWORD_BROWSER', '允许使用密码会话', 'flag'],
    ['HOSPITAL_HN_QA_CONSUMER_INTERACTIVE', '消费医疗交互登录', 'flag'],
    ['AUTOMATED_TEST_TOKEN_USERNAME', '接口登录账号', 'secret'],
    ['HOSPITAL_QA_ADMIN_PASSWORD', 'QA 管理员密码', 'secret'],
    ['HOSPITAL_NJ_ADMIN_PASSWORD', '南京管理员密码', 'secret'],
    ['HOSPITAL_STAGE_ADMIN_PASSWORD_CIPHER', '预发管理员密码密文', 'secret'],
    ['HOSPITAL_HN_QA_H5_ACCESS_TOKEN', '患者 H5 登录令牌', 'secret'],
    ['HOSPITAL_HN_QA_H5_COUPON_ACCOUNT_ID', '优惠券账号 ID', 'secret'],
    ['HOSPITAL_HN_QA_H5_COUPON_TITLE', '优惠券名称'],
    ['HOSPITAL_HN_QA_H5_COUPON_SKU', '优惠券商品 SKU'],
    ['HOSPITAL_HN_QA_H5_WINDOW_POSITION', 'H5 窗口位置', 'text', 'x,y'],
    ['HOSPITAL_HN_QA_MANAGE_WINDOW_POSITION', '管理后台窗口位置', 'text', 'x,y'],
    ['HOSPITAL_HN_QA_CONSUMER_WINDOW_POSITION', '消费医疗窗口位置', 'text', 'x,y'],
  ],
  mini: [
    ['QA_WECHAT_DEVTOOLS_DIR', '开发者工具目录', 'folder', '1.06.2504010，包含 cli.bat'],
    ['MINIAPP_MINIUM_PYTHON', 'Minium Python', 'file', '内置 Python 3.13.5'],
    ['MINIAPP_ENVIRONMENTS_FILE', '海南地域配置', 'file', '留空使用内置海南 QA 配置'],
    ['MINIAPP_HN_RUNNER_DIR', '海南自动化工程', 'folder', '外部仓库下的 test-team-workspace'],
    ['MINIAPP_YC_RUNNER_DIR', '银川自动化工程', 'folder', '外部仓库下的 test-team-workspace-yc-price'],
    ['MINIAPP_HN_PROJECT_PATH', '海南小程序工程', 'folder', '自动匹配 hospital-mini · hn/develop'],
    ['MINIAPP_HN_WS_PORT', '海南调试端口', 'port', '9423'],
    ['MINIAPP_YC_PROJECT_PATH', '银川小程序工程', 'folder', '自动匹配 hospital-mini · develop'],
    ['MINIAPP_WS_PORT', '银川调试端口', 'port', '9437'],
    ['HOSPITAL_HN_QA_MINI_LOGIN_DEVICE', '海南登录设备', 'secret'],
    ['HOSPITAL_YJMINI_OPENID', '银川 OpenID', 'secret'],
    ['HOSPITAL_NJMINI_OPENID', '南京 OpenID', 'secret'],
    ['HOSPITAL_HAINAN_OPENID', '海南 OpenID', 'secret'],
  ],
  source: [
    ['QA_EXTERNAL_DIR', '外部仓库根目录', 'folder', '默认使用项目下的 work/external'],
    ['HOSPITAL_APP_SOURCE_REPO', 'hospital-uni 工程', 'folder', '默认从代码仓库识别，工具可使用随包版本'],
    ['HBUILDERX_HOME', 'HBuilderX', 'folder'],
    ['HOSPITAL_WHITEBOX_JAVA_HOME', '白盒 JDK', 'folder'],
    ['HOSPITAL_WHITEBOX_MAVEN_HOME', 'Maven 目录', 'folder'],
    ['HOSPITAL_WHITEBOX_JARS', '已核验的 JAR 目录', 'folder'],
    ['HOSPITAL_BFF_PNPM_TARBALL', 'BFF 的 pnpm 压缩包', 'file'],
  ],
  data: [
    ['QA_VERIFIED_NOTE_DIR', 'Obsidian 已核验笔记目录', 'folder', '选择知识库内的已核验业务目录'],
    ['PRD_SPREADSHEET_INBOX', '需求附件目录', 'folder', 'outputs/prd-inbox'],
    ['PRD_SPREADSHEET_PYTHON', '表格读取器', 'file', '内置 Python 与 openpyxl'],
    ['TEST_DATA_POOL_DIR', '测试数据池', 'folder', '使用当前 Windows 用户的数据池'],
    ['DMS_API_KEY', 'DMS 只读密钥', 'secret'],
    ['QA_DMS_SCRIPT', 'DMS 只读脚本', 'file', 'dms-readonly/scripts/dms.mjs'],
    ['HOSPITAL_TEST_PHONE', '测试手机号', 'secret'],
    ['HOSPITAL_TEST_IDCARD', '测试证件号', 'secret'],
  ],
  service: [
    ['QA_SERVICE_DB', '服务队列文件', 'file', 'outputs/qa-service/queue.sqlite'],
    ['QA_SERVICE_RECONCILIATION_DIR', '服务对账目录', 'folder'],
    ['QA_DELIVERY_ROUTES_FILE', '上游提测路由', 'file'],
    ['PMS_BINDINGS_FILE', 'PMS 授权绑定', 'file', '配置后原流程可自动提交缺陷'],
    ['PMS_DEPLOYMENTS_FILE', '部署记录', 'file'],
    ['PMS_PAT', 'PMS 访问令牌', 'secret'],
    ['PMS_TOKEN', 'PMS 备用令牌', 'secret'],
  ],
  llm: [
    ['ONEAI_API_KEY', 'OneAI 密钥', 'secret'],
    ['ONEAI_ENDPOINT', '模型服务地址', 'url', '请填入团队提供的模型服务地址'],
    ['ONEAI_MODEL', '模型', 'text', 'glm-5.3-flash'],
  ],
};
export const spec = new Map(Object.entries(fields).flatMap(([group, rows]) => rows.map(([key, label, type = 'text']) => [key, { group, label, type }])));
export const channels = { app:'App', miniapp:'小程序', h5:'H5', web:'运营 Web', api:'接口', source:'源码' };
export const defaults = {
  workspace:'', mode:'bundled', subject:'', environment:'qa', enabled:['gitlab','android','ios','web','data'],
  values:{}, projectMcp:null, codex:'', hudPath:'', agentHud:true, startAgent:false, overlay:true, minimizeTray:true, autoSetup:true, syncNotes:true,
  refresh:5, port:18765, appearance:'dark', motion:true, pinnedTask:'', compact:'normal',
};
export const statusLabels = { running:'进行中', queued:'排队中', waiting:'等待资源', starting:'启动中', idle:'待执行',
  blocked:'需处理', passed:'已通过', failed:'未通过', error:'异常', review:'待复核', finished:'已结束', stopped:'已停止', paused:'已暂停',
  stale:'待确认', partial:'部分完成', untracked:'待登记', info:'已记录' };
export const isId = v => typeof v === 'string' && /^[A-Za-z0-9_][\w.-]{0,127}$/.test(v) &&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(v) && !v.endsWith('.');
export function iosPort(config){
  const url=config.enabled?.includes('ios')&&config.values?.IOS_WEBVIEW_CDP_URL;
  if(!url)return 9231;
  const endpoint=URL.parse(url);
  return endpoint?.protocol==='http:'?Number(endpoint.port||80):9231;
}
export const validPort = v => /^\d{1,5}$/.test(String(v)) && Number(v) > 0 && Number(v) <= 65535;
export const sum = numbers => numbers.reduce((s,n) => s+n,0);
