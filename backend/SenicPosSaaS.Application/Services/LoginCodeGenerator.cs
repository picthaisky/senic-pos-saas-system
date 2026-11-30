using SenicPosSaaS.Domain.Common;

namespace SenicPosSaaS.Application.Services;

/// <summary>Makes shop codes. Replaced in tests, to make two of them collide.</summary>
public interface ILoginCodeGenerator
{
    /// <summary>A random code, which may already belong to a shop.</summary>
    string Next();
}

public class LoginCodeGenerator : ILoginCodeGenerator
{
    /// <summary>Far more than chance ever needs; only a broken generator runs out of them.</summary>
    private const int MaxAttempts = 20;

    public string Next() => LoginCode.Generate();

    /// <summary>
    /// A code no shop has yet. Another request could still take it before this one saves: the
    /// unique index then refuses the save, and the caller starts again with another code.
    /// </summary>
    public static async Task<string> NextFreeAsync(ILoginCodeGenerator generator, Func<string, Task<bool>> isTaken)
    {
        for (var attempt = 1; attempt <= MaxAttempts; attempt++)
        {
            var code = generator.Next();
            if (!await isTaken(code)) return code;
        }
        throw new InvalidOperationException($"No free shop code found in {MaxAttempts} attempts.");
    }
}
