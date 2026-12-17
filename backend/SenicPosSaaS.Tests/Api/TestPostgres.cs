using Npgsql;
using Testcontainers.PostgreSql;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// An empty PostgreSQL database for one test class or factory. It runs in a throw-away Docker
/// container. Where Docker is not available, SENIC_TEST_POSTGRES can name a server instead (a
/// connection string of a superuser): each caller then gets a database of its own there. Only a
/// throw-away server: those databases stay.
/// </summary>
public sealed class TestPostgres : IAsyncDisposable
{
    private static readonly string? External = Environment.GetEnvironmentVariable("SENIC_TEST_POSTGRES");

    /// <summary>Same major version as deploy/docker-compose.yml.</summary>
    private readonly PostgreSqlContainer? _container = string.IsNullOrWhiteSpace(External)
        ? new PostgreSqlBuilder("postgres:16-alpine").Build()
        : null;

    private string? _connectionString;

    public string ConnectionString => _connectionString ?? throw new InvalidOperationException("The test database was not started.");

    public async Task StartAsync()
    {
        if (_container is not null)
        {
            await _container.StartAsync();
            _connectionString = _container.GetConnectionString();
            return;
        }

        var name = "pos_test_" + Guid.NewGuid().ToString("N");
        await using var connection = new NpgsqlConnection(External);
        await connection.OpenAsync();
        await using var create = new NpgsqlCommand($"CREATE DATABASE {name}", connection);
        await create.ExecuteNonQueryAsync();
        _connectionString = new NpgsqlConnectionStringBuilder(External) { Database = name }.ConnectionString;
    }

    public ValueTask DisposeAsync() => _container?.DisposeAsync() ?? ValueTask.CompletedTask;
}
