import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { DATA_DIR, migrate } from './db.ts';
import { ensureAdmin, requireAuth } from './auth.ts';
import { HttpError, seedRoles, upgradeRolePermissions } from './permissions.ts';
import authRoutes from './routes/auth.ts';
import adminRoutes from './routes/admin.ts';
import projectRoutes from './routes/projects.ts';
import issueRoutes from './routes/issues.ts';
import issueExtraRoutes from './routes/issue-extras.ts';
import versionRoutes from './routes/versions.ts';
import componentRoutes from './routes/components.ts';
import filterRoutes from './routes/filters.ts';
import reportRoutes from './routes/reports.ts';
import notificationRoutes from './routes/notifications.ts';
import staffRoutes from './routes/staff.ts';
import customerStatusRoutes from './routes/customer-statuses.ts';
import customerRoutes from './routes/customers.ts';
import customerWorkRoutes, { pingJourney } from './routes/customer-work.ts';
import salesProjectRoutes, { assignCustomerCodes } from './routes/sales-projects.ts';
import customerReportRoutes from './routes/customer-report.ts';
import { syncJourneys } from './journey-sync.ts';
import { startMailer } from './mailer.ts';
import taskRoutes from './routes/tasks.ts';
import productRoutes from './routes/products.ts';
import geoRoutes from './routes/geo.ts';
import departmentRoutes from './routes/departments.ts';
import searchRoutes from './routes/search.ts';
import docRoutes from './routes/docs.ts';
import helpRoutes from './routes/help.ts';
import peopleHistoryRoutes from './routes/people-history.ts';
import { recoverPeopleHistory } from './people-history-recover.ts';
import { seedGeo } from './geo.ts';
import { syncAllProjectProducts } from './project-product.ts';
import { pruneNotifications } from './notify.ts';
import { pruneAudit } from './audit.ts';
import { syncAllEpics } from './issues.ts';
import { autoStartAllSprints } from './sprint-autostart.ts';
import { generateRecurringReports } from './recurring-report.ts';
import { scheduleBackups } from './backup.ts';

migrate();
// Lịch sử phụ trách trước schema v41: khôi phục một lần từ các bản sao lưu; lỗi thì không chặn khởi động, lần sau chạy lại
try { const x = recoverPeopleHistory(); if (x) console.log('[lịch sử phụ trách] khôi phục từ bản sao lưu:', x); } catch (e) { console.error('[lịch sử phụ trách] khôi phục lỗi:', e); }
seedRoles();
seedGeo();
// Danh mục sản phẩm loại Dự án = các dự án
syncAllProjectProducts();
upgradeRolePermissions();
syncAllEpics();
// Epic đã xong hết việc tự chuyển Hoàn thành khi qua ngày kết thúc
setInterval(syncAllEpics, 3600_000).unref();
autoStartAllSprints();
// Task làm báo cáo họp giao ban tự sinh theo kỳ tuần
generateRecurringReports();
setInterval(generateRecurringReports, 3600_000).unref();
// Nhắc hạn (Ping) các bước trong hành trình khách hàng
pingJourney();
setInterval(pingJourney, 3600_000).unref();
// Khách hàng chưa có mã → tự sinh từ tên; hành trình phần III, IV theo dự án sản xuất đã gắn
assignCustomerCodes();
syncJourneys();
setInterval(() => syncJourneys(), 600_000).unref();
ensureAdmin();
scheduleBackups();
startMailer();
pruneNotifications();
setInterval(pruneNotifications, 24 * 3600_000).unref();
pruneAudit();
setInterval(pruneAudit, 24 * 3600_000).unref();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "connect-src 'self'", "font-src 'self' data:",
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '));
  next();
});
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
app.use('/api/auth', authRoutes);
app.use('/api', requireAuth);
app.use('/api', adminRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/projects', versionRoutes);
app.use('/api/projects', componentRoutes);
app.use('/api/filters', filterRoutes);
app.use('/api/issues', issueExtraRoutes);
app.use('/api/issues', issueRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/customer-statuses', customerStatusRoutes);
app.use('/api/customers', customerReportRoutes);
app.use('/api/customers', salesProjectRoutes);
app.use('/api/customers', customerWorkRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/products', productRoutes);
app.use('/api/geo', geoRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/docs', docRoutes);
app.use('/api/help', helpRoutes);
app.use('/api/people-history', peopleHistoryRoutes);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'API không tồn tại')));

// Giao diện web đã build (chế độ production)
const webDist = path.resolve(import.meta.dirname, '../../web/dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist, { index: false, maxAge: '7d' }));
  // Tệp build cũ không còn (sau khi triển khai bản mới) → trả 404, không trả index.html
  app.use('/assets', (_req, res) => { res.status(404).end(); });
  app.get('/{*splat}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Tệp vượt quá dung lượng cho phép' : `Lỗi tải tệp: ${err.message}`;
    return res.status(400).json({ error: msg });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Dữ liệu gửi lên không hợp lệ' });
  console.error(err);
  res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
});

const port = Number(process.env.PORT || 3001);
app.listen(port, () => {
  console.log(`[qlda] API chạy tại http://localhost:${port}  (dữ liệu: ${DATA_DIR})`);
});
