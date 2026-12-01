import { createApp, h } from 'vue';
import { createPinia } from 'pinia';
import { createWebHistory, RouterView } from 'vue-router';
import { ElButton, ElCheckbox, ElCheckboxGroup, ElDialog, ElDrawer, ElForm, ElFormItem, ElInput, ElInputNumber, ElOption, ElPagination, ElSelect, ElSwitch, ElTable, ElTableColumn, ElTag, ElLoading, ElConfigProvider } from 'element-plus';
import 'element-plus/dist/index.css';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { makeRouter } from './router';
import './style.css';

const pinia = createPinia();
const app = createApp({ render: () => h(ElConfigProvider, { locale: zhCn }, () => h(RouterView)) });
// 组件按需注册：模板里新增任何 <el-*> 标签都必须同步加入下面两个数组，否则会被当作未知标签渲染（具名插槽与 v-model 全部失效）
for (const component of [ElButton, ElCheckbox, ElCheckboxGroup, ElDialog, ElDrawer, ElForm, ElFormItem, ElInput, ElInputNumber, ElOption, ElPagination, ElSelect, ElSwitch, ElTable, ElTableColumn, ElTag]) app.component(component.name!, component);
app.directive('loading', ElLoading.directive);
app.use(pinia).use(makeRouter(createWebHistory(), pinia)).mount('#app');