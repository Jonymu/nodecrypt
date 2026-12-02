// Use DOMPurify to safely handle HTML content
// 使用 DOMPurify 安全处理 HTML 内容
import DOMPurify from 'dompurify';

// Escape HTML special characters
// 转义 HTML 特殊字符
export function escapeHTML(str) {
	if (typeof str !== 'string') return '';
	// 使用替换方法确保 HTML 特殊字符被转义，而不是被移除
	// 这样 <java> 会变成 &lt;java&gt; 而不是被删除
	return str.replace(/[&<>"']/g, function(c) {
		return {
			'&': '&amp;',  // & 转为 &amp;
			'<': '&lt;',   // < 转为 &lt;
			'>': '&gt;',   // > 转为 &gt;
			'"': '&quot;', // " 转为 &quot;
			"'": '&#39;'   // ' 转为 &#39;
		}[c];
	});
}

// 把 http(s) 链接变成可点的新窗口链接（转义之后再做，避免注入）
// Turn http(s) URLs into clickable links after escaping, so nothing can be injected
function linkify(escaped) {
	return escaped.replace(/(https?:\/\/[^\s<>"'`]+)/gi, (match) => {
		// 句末标点不属于链接
		const trailing = match.match(/[)\].,!?:;，。！？：；、）】」]+$/);
		const tail = trailing ? trailing[0] : '';
		const url = tail ? match.slice(0, -tail.length) : match;
		if (!url || !/^https?:\/\//i.test(url)) return match;
		return `<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${url}</a>${tail}`;
	});
}

// Convert text to HTML, preserving line breaks
// 将文本转换为 HTML，保留换行符
export function textToHTML(text) {
	if (typeof text !== 'string') return '';
	// 先进行 HTML 转义，然后将换行符替换为 <br> 标签
	// 最后使用 DOMPurify 确保结果是安全的 HTML
	const escaped = escapeHTML(text);
	const linked = linkify(escaped);
	const withLineBreaks = linked.replace(/\n/g, '<br>');
	return DOMPurify.sanitize(withLineBreaks, {
		ALLOWED_TAGS: ['br', 'a'],
		ALLOWED_ATTR: ['href', 'target', 'rel'],
	});
}