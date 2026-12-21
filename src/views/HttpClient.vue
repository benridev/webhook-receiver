<template>
  <div class="min-h-screen bg-gray-50">
    <!-- Header -->
    <nav class="bg-white shadow">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div class="flex justify-between h-16">
          <div class="flex items-center gap-4">
            <router-link to="/dashboard" class="text-sm text-indigo-600 hover:text-indigo-800">
              ← Dashboard
            </router-link>
            <h1 class="text-xl font-bold text-gray-900">HTTP Client</h1>
          </div>
          <div class="flex items-center text-xs text-gray-500">
            Requests are sent from the Vercel server
          </div>
        </div>
      </div>
    </nav>

    <div class="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8 space-y-6">
      <!-- Request -->
      <div class="bg-white shadow rounded-lg p-6">
        <form @submit.prevent="send" class="space-y-4">
          <div class="flex gap-2">
            <select
              v-model="method"
              class="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium"
            >
              <option v-for="m in methods" :key="m" :value="m">{{ m }}</option>
            </select>
            <input
              v-model="url"
              type="url"
              required
              placeholder="https://api.example.com/resource"
              class="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-indigo-500"
            />
            <button
              type="submit"
              :disabled="sending"
              class="px-6 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50"
            >
              {{ sending ? 'Sending...' : 'Send' }}
            </button>
          </div>

          <div class="flex items-center gap-4 text-sm">
            <button type="button" @click="newRequest" class="text-indigo-600 hover:text-indigo-800">
              New request
            </button>
            <button type="button" @click="openImport" class="text-indigo-600 hover:text-indigo-800">
              Import cURL
            </button>
            <button type="button" @click="copyAsCurl" class="text-indigo-600 hover:text-indigo-800">
              Copy as cURL
            </button>
            <span v-if="notice" class="text-xs text-green-700">{{ notice }}</span>
          </div>

          <div v-if="endpoints.length" class="flex items-center gap-2 text-sm">
            <span class="text-gray-600">Send to my endpoint:</span>
            <select
              @change="useEndpoint($event.target.value); $event.target.value = ''"
              class="rounded-md border border-gray-300 px-2 py-1 text-sm"
            >
              <option value="">Choose…</option>
              <option v-for="e in endpoints" :key="e.id" :value="e.path">
                {{ e.description || 'Unnamed' }} ({{ e.path === 'check_request' ? 'any request' : 'LINE' }}) — {{ e.path }}
              </option>
            </select>
            <span class="text-xs text-gray-500">then check its logs on the Dashboard</span>
          </div>

          <!-- Request tabs -->
          <div class="flex border-b">
            <button
              v-for="tab in ['headers', 'body', 'options']"
              :key="tab"
              type="button"
              @click="requestTab = tab"
              :class="requestTab === tab
                ? 'border-b-2 border-indigo-600 text-indigo-600'
                : 'text-gray-500 hover:text-gray-700'"
              class="px-3 py-1 text-sm font-medium capitalize"
            >
              {{ tab }}
              <span v-if="tab === 'headers' && activeHeaderCount" class="text-xs">({{ activeHeaderCount }})</span>
            </button>
          </div>

          <!-- Headers -->
          <div v-if="requestTab === 'headers'" class="space-y-2">
            <div v-for="(h, i) in headers" :key="i" class="flex gap-2 items-center">
              <input v-model="h.enabled" type="checkbox" />
              <input
                v-model="h.key"
                placeholder="Header name"
                class="flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm"
              />
              <input
                v-model="h.value"
                placeholder="Value"
                class="flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm"
              />
              <button type="button" @click="headers.splice(i, 1)" class="text-gray-400 hover:text-red-600 px-2">✕</button>
            </div>
            <button
              type="button"
              @click="headers.push({ key: '', value: '', enabled: true })"
              class="text-sm text-indigo-600 hover:text-indigo-800"
            >
              + Add header
            </button>
          </div>

          <!-- Body -->
          <div v-else-if="requestTab === 'body'">
            <p v-if="method === 'GET' || method === 'HEAD'" class="text-sm text-gray-500 mb-2">
              {{ method }} requests do not send a body.
            </p>
            <div class="flex items-center gap-4 mb-2 text-sm">
              <label class="flex items-center gap-1">
                <input v-model="bodyType" type="radio" value="json" /> JSON
              </label>
              <label class="flex items-center gap-1">
                <input v-model="bodyType" type="radio" value="text" /> Raw text
              </label>
              <button
                v-if="bodyType === 'json'"
                type="button"
                @click="formatBody"
                class="text-indigo-600 hover:text-indigo-800"
              >
                Format
              </button>
            </div>
            <textarea
              v-model="body"
              rows="10"
              :placeholder="bodyType === 'json' ? '{ &quot;key&quot;: &quot;value&quot; }' : 'Raw body'"
              class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-mono"
            ></textarea>
          </div>

          <!-- Options -->
          <div v-else class="space-y-3 text-sm">
            <label class="flex items-center gap-2">
              Timeout (ms)
              <input
                v-model.number="timeout"
                type="number"
                min="1000"
                max="25000"
                step="1000"
                class="w-28 rounded-md border border-gray-300 px-2 py-1"
              />
              <span class="text-gray-500">max 25000</span>
            </label>
            <label class="flex items-center gap-2">
              <input v-model="followRedirects" type="checkbox" /> Follow redirects
            </label>
          </div>
        </form>
      </div>

      <!-- Error -->
      <div v-if="error" class="bg-red-50 border border-red-200 text-red-800 rounded-lg p-4 text-sm">
        {{ error }}
      </div>

      <!-- Response -->
      <div v-if="response" class="bg-white shadow rounded-lg p-6">
        <div class="flex flex-wrap items-center gap-4 mb-4">
          <h2 class="text-lg font-semibold">Response</h2>
          <span :class="statusClass" class="px-2.5 py-0.5 rounded-full text-sm font-medium">
            {{ response.status }} {{ response.statusText }}
          </span>
          <span class="text-sm text-gray-500">{{ response.durationMs }} ms</span>
          <span class="text-sm text-gray-500">{{ formatSize(response.size) }}</span>
          <span v-if="response.truncated" class="text-xs text-orange-600">(truncated to 1 MB)</span>
          <button @click="copyBody" class="ml-auto text-sm text-indigo-600 hover:text-indigo-800">
            Copy body
          </button>
        </div>

        <div v-if="response.redirects?.length" class="text-xs text-gray-500 mb-3">
          Redirected {{ response.redirects.length }}× → {{ response.finalUrl }}
        </div>

        <div class="flex border-b mb-3">
          <button
            v-for="tab in ['body', 'headers']"
            :key="tab"
            @click="responseTab = tab"
            :class="responseTab === tab
              ? 'border-b-2 border-indigo-600 text-indigo-600'
              : 'text-gray-500 hover:text-gray-700'"
            class="px-3 py-1 text-sm font-medium capitalize"
          >
            {{ tab }}
            <span v-if="tab === 'headers'" class="text-xs">({{ Object.keys(response.headers).length }})</span>
          </button>
        </div>

        <pre
          v-if="responseTab === 'body'"
          class="p-3 bg-gray-100 rounded text-xs overflow-auto max-h-[60vh] whitespace-pre-wrap break-all"
        >{{ prettyBody || '(empty body)' }}</pre>

        <table v-else class="w-full text-sm">
          <tbody>
            <tr v-for="(value, key) in response.headers" :key="key" class="border-b last:border-0">
              <td class="py-1.5 pr-4 font-medium text-gray-700 align-top whitespace-nowrap">{{ key }}</td>
              <td class="py-1.5 text-gray-600 break-all">{{ value }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Import cURL modal -->
    <div
      v-if="showImport"
      class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50"
      @click.self="showImport = false"
    >
      <div class="bg-white rounded-lg max-w-3xl w-full p-6 space-y-3">
        <div class="flex justify-between items-center">
          <h3 class="text-lg font-semibold">Import cURL</h3>
          <button @click="showImport = false" class="text-gray-500 hover:text-gray-700">✕</button>
        </div>
        <p class="text-sm text-gray-600">
          In Chrome DevTools → Network, right-click a request →
          <span class="font-medium">Copy → Copy as cURL (bash)</span>, then paste it here.
        </p>
        <textarea
          v-model="curlText"
          rows="12"
          placeholder="curl 'https://api.example.com/...' -H 'accept: application/json' ..."
          class="w-full rounded-md border border-gray-300 px-3 py-2 text-xs font-mono"
        ></textarea>
        <div v-if="importError" class="text-sm text-red-700">{{ importError }}</div>
        <div class="flex justify-end gap-2">
          <button
            @click="showImport = false"
            class="px-4 py-2 text-sm text-gray-700 hover:text-gray-900"
          >
            Cancel
          </button>
          <button
            @click="importCurl"
            :disabled="!curlText.trim()"
            class="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50 text-sm"
          >
            Import
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { ref, computed, onMounted } from 'vue';
import api from '../utils/api';
import { parseCurl, toCurl } from '../utils/curl';

export default {
  name: 'HttpClient',
  setup() {
    const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
    const method = ref('GET');
    const url = ref('');
    const headers = ref([{ key: '', value: '', enabled: true }]);
    const bodyType = ref('json');
    const body = ref('');
    const timeout = ref(10000);
    const followRedirects = ref(true);
    const requestTab = ref('headers');
    const responseTab = ref('body');
    const sending = ref(false);
    const response = ref(null);
    const error = ref('');

    // Clear everything from the previous request: inputs, options and response.
    const newRequest = () => {
      method.value = 'GET';
      url.value = '';
      headers.value = [{ key: '', value: '', enabled: true }];
      bodyType.value = 'json';
      body.value = '';
      timeout.value = 10000;
      followRedirects.value = true;
      requestTab.value = 'headers';
      responseTab.value = 'body';
      response.value = null;
      error.value = '';
    };

    const endpoints = ref([]);
    onMounted(async () => {
      try {
        endpoints.value = await api.getEndpoints();
      } catch {
        // Shortcut list is optional; the client works without it
      }
    });
    const useEndpoint = (path) => {
      if (!path) return;
      url.value = path === 'check_request'
        ? `${window.location.origin}/api/check_request`
        : `${window.location.origin}/api/webhook/${path}`;
    };

    const activeHeaderCount = computed(
      () => headers.value.filter(h => h.enabled && h.key.trim()).length
    );

    const statusClass = computed(() => {
      const s = response.value?.status || 0;
      if (s < 300) return 'bg-green-100 text-green-800';
      if (s < 400) return 'bg-blue-100 text-blue-800';
      if (s < 500) return 'bg-orange-100 text-orange-800';
      return 'bg-red-100 text-red-800';
    });

    const prettyBody = computed(() => {
      const r = response.value;
      if (!r) return '';
      return r.json != null ? JSON.stringify(r.json, null, 2) : r.body;
    });

    const formatBody = () => {
      try {
        body.value = JSON.stringify(JSON.parse(body.value), null, 2);
      } catch {
        alert('Body is not valid JSON');
      }
    };

    const formatSize = (bytes) => {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    };

    // Headers and body exactly as they will be sent; null if the JSON body is invalid.
    const buildRequest = () => {
      const reqHeaders = headers.value
        .filter(h => h.enabled && h.key.trim())
        .map(h => ({ key: h.key.trim(), value: h.value }));

      let reqBody;
      if (body.value.trim() && !['GET', 'HEAD'].includes(method.value)) {
        if (bodyType.value === 'json') {
          try {
            JSON.parse(body.value);
          } catch {
            return null;
          }
          if (!reqHeaders.some(h => h.key.toLowerCase() === 'content-type')) {
            reqHeaders.push({ key: 'Content-Type', value: 'application/json' });
          }
        }
        reqBody = body.value;
      }
      return { reqHeaders, reqBody };
    };

    const send = async () => {
      error.value = '';
      response.value = null;

      const built = buildRequest();
      if (!built) {
        error.value = 'Body is not valid JSON';
        return;
      }
      const { reqHeaders, reqBody } = built;

      sending.value = true;
      try {
        response.value = await api.sendRequest({
          method: method.value,
          url: url.value,
          headers: reqHeaders,
          body: reqBody,
          timeout: timeout.value,
          followRedirects: followRedirects.value,
        });
        responseTab.value = 'body';
      } catch (err) {
        error.value = err.response?.data?.error || err.message || 'Request failed';
      } finally {
        sending.value = false;
      }
    };

    // ── cURL import / export ──
    const showImport = ref(false);
    const curlText = ref('');
    const importError = ref('');
    const notice = ref('');
    const flash = (msg) => {
      notice.value = msg;
      setTimeout(() => { if (notice.value === msg) notice.value = ''; }, 6000);
    };

    const openImport = () => {
      curlText.value = '';
      importError.value = '';
      showImport.value = true;
    };

    const importCurl = () => {
      importError.value = '';
      let parsed;
      try {
        parsed = parseCurl(curlText.value);
      } catch (err) {
        importError.value = err.message;
        return;
      }

      // Start from a clean request so nothing from the previous one carries over
      newRequest();

      method.value = methods.includes(parsed.method) ? parsed.method : 'GET';
      url.value = parsed.url;
      headers.value = parsed.headers.length
        ? parsed.headers.map(h => ({ ...h, enabled: true }))
        : [{ key: '', value: '', enabled: true }];

      body.value = parsed.body;
      bodyType.value = 'text';
      if (parsed.body) {
        try {
          body.value = JSON.stringify(JSON.parse(parsed.body), null, 2);
          bodyType.value = 'json';
        } catch { /* not JSON: keep raw text */ }
      }

      requestTab.value = parsed.body ? 'body' : 'headers';
      showImport.value = false;

      const parts = [`Imported ${method.value} with ${parsed.headers.length} header(s)`];
      if (parsed.warnings.length) parts.push(parsed.warnings.join('; '));
      flash(parts.join(' — '));
    };

    const copyAsCurl = () => {
      if (!url.value) {
        flash('Enter a URL first');
        return;
      }
      const built = buildRequest();
      if (!built) {
        error.value = 'Body is not valid JSON';
        return;
      }
      navigator.clipboard.writeText(toCurl({
        method: method.value,
        url: url.value,
        headers: built.reqHeaders,
        body: built.reqBody,
      }));
      flash('cURL copied to clipboard');
    };

    const copyBody = () => {
      navigator.clipboard.writeText(prettyBody.value);
    };

    return {
      methods, method, url, headers, bodyType, body, timeout, followRedirects,
      requestTab, responseTab, sending, response, error,
      activeHeaderCount, statusClass, prettyBody,
      formatBody, formatSize, send, copyBody, endpoints, useEndpoint,
      newRequest, showImport, curlText, importError, notice, openImport, importCurl, copyAsCurl,
    };
  }
};
</script>
