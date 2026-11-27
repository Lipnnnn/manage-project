import { createApp, h } from 'vue';
import { createPinia } from 'pinia';
import { createWebHistory, RouterView } from 'vue-router';
import { ElButton, ElCheckbox, ElCheckboxGroup, ElDialog, ElForm, ElFormItem, ElInput, ElInputNumber, ElOption, ElPagination, ElSelect, ElSwitch, ElTable, ElTableColumn, ElTag, ElLoading, ElConfigProvider } from 'element-plus';
import 'element-plus/dist/index.css';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { makeRouter } from './router';
import './style.css';

const pinia = createPinia();
const app = createApp({ render: () => h(ElConfigProvider, { locale: zhCn }, () => h(RouterView)) });
for (const component of [ElButton, ElCheckbox, ElCheckboxGroup, ElDialog, ElForm, ElFormItem, ElInput, ElInputNumber, ElOption, ElPagination, ElSelect, ElSwitch, ElTable, ElTableColumn, ElTag]) app.component(component.name!, component);
app.directive('loading', ElLoading.directive);
app.use(pinia).use(makeRouter(createWebHistory(), pinia)).mount('#app');