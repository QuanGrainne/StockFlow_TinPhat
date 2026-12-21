using System.Text.Json.Serialization.Metadata;
using Microsoft.EntityFrameworkCore;
using StockFlow.API;
using StockFlow.Application;
using StockFlow.Infrastructure;

// Support PostgreSQL timestamp without time zone with DateTime.UtcNow/DateTime.Now
AppContext.SetSwitch("Npgsql.EnableLegacyTimestampBehavior", true);

// Thông báo hệ thống bằng tiếng Việt (Report 3 – 4.1): số tiền/số lượng định dạng vi-VN ("2.000.000")
// bất kể culture của máy chạy API (INT-CRD-06-01). JSON và model binding query vẫn dùng InvariantCulture.
var viCulture = new System.Globalization.CultureInfo("vi-VN");
System.Globalization.CultureInfo.DefaultThreadCurrentCulture = viCulture;
System.Globalization.CultureInfo.DefaultThreadCurrentUICulture = viCulture;
System.Globalization.CultureInfo.CurrentCulture = viCulture;
System.Globalization.CultureInfo.CurrentUICulture = viCulture;

var builder = WebApplication.CreateBuilder(args);

// ─── Services ────────────────────────────────────────────────────────────────
builder.Services.AddControllers().AddJsonOptions(options =>
{
    var json = options.JsonSerializerOptions;
    json.TypeInfoResolver = (json.TypeInfoResolver ?? new DefaultJsonTypeInfoResolver())
        .WithAddedModifier(NoteInput.Configure);
});
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new() { Title = "StockFlow API", Version = "v1" });
    // Add JWT bearer support to Swagger UI
    c.AddSecurityDefinition("Bearer", new()
    {
        Name = "Authorization",
        Type = Microsoft.OpenApi.Models.SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = Microsoft.OpenApi.Models.ParameterLocation.Header,
        Description = "Enter your JWT token in the field below."
    });
    c.AddSecurityRequirement(new()
    {
        {
            new() { Reference = new() { Type = Microsoft.OpenApi.Models.ReferenceType.SecurityScheme, Id = "Bearer" } },
            []
        }
    });
});

// Thư mục lưu file ảnh hàng hóa. Docker đặt Storage__UploadsPath=/app/uploads (volume "uploads");
// chạy dev không cấu hình thì dùng StockFlow.API/uploads (đã có trong .gitignore).
if (string.IsNullOrWhiteSpace(builder.Configuration["Storage:UploadsPath"]))
{
    builder.Configuration["Storage:UploadsPath"] = Path.Combine(builder.Environment.ContentRootPath, "uploads");
}

// Layer registrations
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);

// CORS — update origins for production
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowFrontend", policy =>
        policy.WithOrigins("http://localhost:3000")
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials());
});

// JWT Authentication
builder.Services.AddAuthentication(Microsoft.AspNetCore.Authentication.JwtBearer.JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.Events = new Microsoft.AspNetCore.Authentication.JwtBearer.JwtBearerEvents
        {
            OnTokenValidated = async context =>
            {
                var identity = context.Principal?.Identity as System.Security.Claims.ClaimsIdentity;
                if (identity == null || !int.TryParse(identity.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value, out var id))
                {
                    context.Fail("Phiên đăng nhập không hợp lệ.");
                    return;
                }
                var db = context.HttpContext.RequestServices.GetRequiredService<StockFlow.Application.Common.Interfaces.IStockFlowDbContext>();
                var account = await db.SecUsers.AsNoTracking().Where(u => u.UserId == id && u.IsActive != false)
                    .Select(u => new
                    {
                        u.SessionVersion,
                        Roles = u.JncUserRoles.Select(r => r.Role.RoleName).ToList(),
                        Warehouses = u.JncUserWarehouseAccesses.Where(w => w.Warehouse.IsActive != false)
                            .Select(w => w.WarehouseId).ToList()
                    }).SingleOrDefaultAsync(context.HttpContext.RequestAborted);
                if (account == null || (identity.FindFirst("SessionVersion")?.Value ?? "0") != account.SessionVersion.ToString())
                {
                    context.Fail("Phiên đăng nhập không còn hiệu lực.");
                    return;
                }
                foreach (var claim in identity.Claims.Where(c => c.Type == identity.RoleClaimType || c.Type == "WarehouseId").ToList())
                    identity.RemoveClaim(claim);
                foreach (var role in account.Roles)
                    if (!string.IsNullOrWhiteSpace(role)) identity.AddClaim(new(identity.RoleClaimType, role));
                foreach (var warehouse in account.Warehouses)
                    identity.AddClaim(new("WarehouseId", warehouse.ToString()));
            }
        };
        options.TokenValidationParameters = new()
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = builder.Configuration["Jwt:Issuer"],
            ValidAudience = builder.Configuration["Jwt:Audience"],
            IssuerSigningKey = new Microsoft.IdentityModel.Tokens.SymmetricSecurityKey(
                System.Text.Encoding.UTF8.GetBytes(builder.Configuration["Jwt:SecretKey"]!))
        };
    });

// Mặc định MỌI endpoint đều yêu cầu đăng nhập (trừ endpoint gắn [AllowAnonymous] như login/health).
// Quyền theo chức năng gắn bằng [RequirePermission("MODULE_ACTION")] trên từng action.
builder.Services.AddAuthorization(options =>
{
    options.FallbackPolicy = new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build();
});
builder.Services.AddScoped<Microsoft.AspNetCore.Authorization.IAuthorizationHandler,
    StockFlow.API.Authorization.PermissionAuthorizationHandler>();
builder.Services.AddScoped<Microsoft.AspNetCore.Authorization.IAuthorizationHandler,
    StockFlow.API.Authorization.AdminAuthorizationHandler>();
builder.Services.AddScoped<Microsoft.AspNetCore.Authorization.IAuthorizationHandler,
    StockFlow.API.Authorization.FeatureAuthorizationHandler>();
builder.Services.AddSingleton<Microsoft.AspNetCore.Authorization.IAuthorizationMiddlewareResultHandler,
    StockFlow.API.Authorization.JsonAuthorizationResultHandler>();

// ─── Pipeline ─────────────────────────────────────────────────────────────────
var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseMiddleware<StockFlow.API.Middleware.ExceptionHandlingMiddleware>();

// Phục vụ file ảnh hàng hóa ở /api/uploads/... Đặt TRƯỚC UseAuthentication/UseAuthorization để ảnh
// xem được không cần đăng nhập (thẻ <img> không gửi token). Chỉ phục vụ file có thật, không liệt kê thư mục.
var uploadsPath = app.Configuration["Storage:UploadsPath"]!;
Directory.CreateDirectory(uploadsPath);
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(uploadsPath),
    RequestPath = StockFlow.Application.Common.Interfaces.IImageStorage.PublicPathPrefix,
    OnPrepareResponse = ctx =>
    {
        // Tên file là GUID, không bao giờ bị ghi đè → cho trình duyệt lưu đệm lâu
        ctx.Context.Response.Headers.CacheControl = "public,max-age=31536000,immutable";
        ctx.Context.Response.Headers.XContentTypeOptions = "nosniff";
    }
});

app.UseCors("AllowFrontend");
if (!app.Environment.IsDevelopment())
{
    app.UseHttpsRedirection();
}
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();

// ─── Auto-apply EF Core Migrations on startup ─────────────────────────────────
using (var scope = app.Services.CreateScope())
{
    var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();
    try
    {
        var dbContext = scope.ServiceProvider.GetRequiredService<StockFlow.Infrastructure.Persistence.StockFlowDbContext>();
        logger.LogInformation("Applying EF Core database migrations if any pending...");
        await dbContext.Database.MigrateAsync();
        logger.LogInformation("Seeding initial database records if required...");
        // Seed:DemoData=false (deploy) → không tạo lại nhân viên / kho mẫu; mặc định true cho môi trường dev
        var seedDemoData = app.Configuration.GetValue("Seed:DemoData", true);
        await StockFlow.Infrastructure.Persistence.DatabaseSeeder.SeedAsync(dbContext, seedDemoData);
        logger.LogInformation("Database is up to date and seeded.");
    }
    catch (Exception ex)
    {
        logger.LogError(ex, "An error occurred while migrating/seeding the database.");
    }
}

app.Run();
